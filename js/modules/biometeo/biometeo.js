/* ============================================================
   biometeo.js — Módulo de biometeorología (Fase 2)
   -----------------------------------------------------------
   Dos mitades:
   1) Clima: trae presión, temperatura y humedad desde Open-Meteo
      (lib/weather.js), guarda un snapshot diario en la base y
      muestra las tendencias, con énfasis en los cambios bruscos
      de presión.
   2) Motor de correlación (3 capas, sobre lib/stats.js): cruza tu
      registro de síntomas con las variables ambientales.

   Contrato de módulo aislado: Biometeo.montar / .desmontar.
   Reutiliza del núcleo: Config, DB, I18N, graficaLineas, stats,
   weather. No modifica otros módulos.
   ============================================================ */

import { DB }     from "../../core/db.js";
import { I18N }   from "../../core/i18n.js";
import { Config } from "../../core/config.js";
import { el, toast } from "../../ui/components.js";
import { graficaLineas } from "../../ui/charts.js";
import { sincronizarRecientes } from "../../lib/weather.js";
import { spearman, compararGrupos, confiabilidad, fuerza }
  from "../../lib/stats.js";

const CSS_ID = "biometeo-css";
const UMBRAL_PRESION = 6;   // hPa: cambio de presión considerado "brusco"
const DIAS_TENDENCIA = 45;  // ventana visible de las gráficas

// Variables ambientales que el motor puede analizar.
const VARIABLES = [
  { id: "presion",     unidad: "hPa", i18n: "biometeo.presion",     color: "#61afef" },
  { id: "temperatura", unidad: "°C",  i18n: "biometeo.temperatura", color: "#e5c07b" },
  { id: "humedad",     unidad: "%",   i18n: "biometeo.humedad",     color: "#56b6c2" },
];

// Tipos de síntoma sugeridos en el formulario (el usuario puede escribir otros).
const TIPOS_SUGERIDOS = [
  "migraña", "dolor articular", "ánimo", "energía", "sueño", "claridad", "mal humor",
];

let contenedorRef = null;
let estado = { tipo: null, variable: "presion", fechaReg: null };

/* =================================================================
   Utilidades
   ================================================================= */

function hoyISO(tz) {
  const p = {};
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  });
  for (const { type, value } of dtf.formatToParts(new Date())) p[type] = value;
  return `${p.year}-${p.month}-${p.day}`;
}

function fmt(x, dec = 1) {
  if (x == null || Number.isNaN(x)) return "—";
  return (Math.round(x * 10 ** dec) / 10 ** dec).toFixed(dec);
}

// Genera un eje continuo de fechas 'YYYY-MM-DD' entre dos extremos.
function rangoFechas(desde, hasta) {
  const out = [];
  const d = new Date(desde + "T00:00:00Z");
  const fin = new Date(hasta + "T00:00:00Z");
  while (d <= fin) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/* =================================================================
   Acceso a datos (snapshots y registros)
   ================================================================= */

// Inserta o actualiza SOLO las columnas de clima del snapshot del día,
// sin tocar otras columnas (kp, amanecer...) que otros módulos rellenan.
function guardarSnapshotsClima(filas) {
  for (const f of filas) {
    const ex = DB.query("SELECT id FROM snapshots WHERE fecha = ?", [f.fecha]);
    if (ex.length) {
      DB.run(
        "UPDATE snapshots SET presion=?, temperatura=?, humedad=?, fuente=? WHERE fecha=?",
        [f.presion, f.temperatura, f.humedad, f.fuente, f.fecha]
      );
    } else {
      DB.run(
        "INSERT INTO snapshots (fecha, presion, temperatura, humedad, fuente) VALUES (?,?,?,?,?)",
        [f.fecha, f.presion, f.temperatura, f.humedad, f.fuente]
      );
    }
  }
  return DB.guardar(); // una sola persistencia al final del lote
}

function leerSnapshots() {
  return DB.query(
    "SELECT fecha, presion, temperatura, humedad FROM snapshots " +
    "WHERE presion IS NOT NULL OR temperatura IS NOT NULL OR humedad IS NOT NULL " +
    "ORDER BY fecha"
  );
}

function tiposRegistrados() {
  return DB.query("SELECT DISTINCT tipo FROM registros ORDER BY tipo")
    .map((r) => r.tipo).filter(Boolean);
}

/* =================================================================
   Construcción de series alineadas para el motor de correlación
   Eje diario continuo entre el primer y el último snapshot, para
   que los desfases de 24 y 48 horas sean reales aunque falte algún
   día. La intensidad del síntoma se toma como 0 en los días sin
   registro (síntoma ausente).
   ================================================================= */

function construirSeries(tipo, variableId) {
  const snaps = leerSnapshots();
  if (snaps.length < 2) return null;

  const fechas = rangoFechas(snaps[0].fecha, snaps[snaps.length - 1].fecha);
  const mapEnv = new Map(snaps.map((s) => [s.fecha, s[variableId]]));

  const regs = DB.query(
    "SELECT substr(fecha,1,10) AS f, MAX(intensidad) AS inten " +
    "FROM registros WHERE tipo = ? GROUP BY f", [tipo]
  );
  const mapInt = new Map(regs.map((r) => [r.f, r.inten]));

  const env = fechas.map((f) => mapEnv.has(f) ? mapEnv.get(f) : null);
  const inten = fechas.map((f) => mapInt.has(f) ? mapInt.get(f) : 0);

  // Variantes con desfase temporal (capa 3).
  const desfase = (k) => env.map((_, i) => i - k >= 0 ? env[i - k] : null);
  const cambio = (k) => env.map((v, i) =>
    i - k >= 0 && v != null && env[i - k] != null ? v - env[i - k] : null);

  return {
    fechas, env, inten,
    variantes: {
      mismo_dia:     env,
      un_dia:        desfase(1),
      dos_dias:      desfase(2),
      cambio_24h:    cambio(1),
      cambio_48h:    cambio(2),
    },
  };
}

const ORDEN_VARIANTES = ["mismo_dia", "un_dia", "dos_dias", "cambio_24h", "cambio_48h"];

function analizar(tipo, variableId) {
  const s = construirSeries(tipo, variableId);
  if (!s) return null;

  // Capa 2: correlación del mismo día.
  const capa2 = spearman(s.inten, s.variantes.mismo_dia);

  // Capa 3: correlación con cada desfase.
  const capa3 = ORDEN_VARIANTES.map((v) => {
    const r = spearman(s.inten, s.variantes[v]);
    return { variante: v, ...r };
  });

  // Capa 1: comparación de grupos usando el cambio de 24 h.
  const con = [], sin = [];
  s.inten.forEach((it, i) => {
    const val = s.variantes.cambio_24h[i];
    if (val == null) return;
    (it >= 1 ? con : sin).push(val);
  });
  const capa1 = compararGrupos(con, sin);

  // Mejor desfase con muestra suficiente.
  const mejor = capa3
    .filter((c) => c.rho != null && confiabilidad(c.n).suficiente)
    .sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho))[0] || null;

  return { capa1, capa2, capa3, mejor, diasTotales: s.fechas.length };
}

/* =================================================================
   Datos de ejemplo (para probar el motor sin semanas de registro)
   Genera síntomas correlacionados con las caídas de presión reales
   ya sincronizadas, con un ligero desfase de un día.
   ================================================================= */

function generarEjemplo() {
  const snaps = leerSnapshots();
  if (snaps.length < 5) {
    return { ok: false };
  }
  // Limpia ejemplos anteriores de "migraña" para no duplicar.
  DB.run("DELETE FROM registros WHERE tipo = 'migraña'");

  for (let i = 1; i < snaps.length; i++) {
    const camb = (snaps[i].presion ?? 0) - (snaps[i - 1].presion ?? 0);
    // Caída de presión en 24 h -> mayor intensidad de migraña ese día.
    const caida = Math.max(0, -camb);
    const ruido = Math.random() * 3;
    const intensidad = Math.round(Math.min(10, caida * 1.3 + ruido - 1.5));
    if (intensidad >= 2) {
      DB.run(
        "INSERT INTO registros (fecha, tipo, intensidad, notas) VALUES (?,?,?,?)",
        [snaps[i].fecha, "migraña", intensidad, "(ejemplo)"]
      );
    }
  }
  return DB.guardar().then(() => ({ ok: true }));
}

/* =================================================================
   Vista
   ================================================================= */

async function render() {
  const ubi = Config.getUbicacion();
  if (!estado.fechaReg) estado.fechaReg = hoyISO(ubi.tz);

  const snaps = leerSnapshots();
  const tipos = tiposRegistrados();
  if (!estado.tipo) estado.tipo = tipos[0] || null;

  const raiz = el("div", { class: "contenido" }, [
    el("div", { class: "vista-header" }, [
      el("h1", { "data-i18n": "biometeo.titulo" }),
      el("p", { "data-i18n": "biometeo.desc" }),
    ]),
    panelClima(ubi, snaps),
    panelTendencias(snaps),
    panelRegistro(ubi),
    panelMotor(tipos),
  ]);

  contenedorRef.innerHTML = "";
  contenedorRef.appendChild(raiz);
  I18N.aplicar(raiz);
  renderAnalisis(); // llena el resultado del motor
}

// --- Panel: sincronización de clima ---
function panelClima(ubi, snaps) {
  const info = snaps.length
    ? `${snaps.length} ${I18N.t("biometeo.dias_guardados")} · ${snaps[0].fecha} → ${snaps[snaps.length - 1].fecha}`
    : I18N.t("biometeo.sin_datos_clima");

  const btnSync = el("button", { class: "btn btn-primary", "data-i18n": "biometeo.sincronizar" });
  btnSync.addEventListener("click", async () => {
    btnSync.disabled = true;
    const original = btnSync.textContent;
    btnSync.textContent = I18N.t("biometeo.sincronizando");
    try {
      const filas = await sincronizarRecientes(ubi.lat, ubi.lon, ubi.tz, 60);
      await guardarSnapshotsClima(filas);
      toast(I18N.t("biometeo.sync_ok"));
      await render();
    } catch (err) {
      console.error(err);
      btnSync.disabled = false;
      btnSync.textContent = original;
      toast(I18N.t("biometeo.sync_error"), "error");
    }
  });

  return el("div", { class: "panel" }, [
    el("h2", { "data-i18n": "biometeo.clima" }),
    el("p", { class: "bio-tenue", "data-i18n": "biometeo.clima_desc" }),
    el("div", { class: "acciones-fila" }, [
      btnSync,
      el("span", { class: "chip", text: `📍 ${ubi.nombre}` }),
    ]),
    el("div", { class: "bio-info", text: info }),
  ]);
}

// --- Panel: tendencias (3 gráficas) ---
function panelTendencias(snaps) {
  if (snaps.length < 2) {
    return el("div", { class: "panel", style: "margin-top:20px" }, [
      el("h2", { "data-i18n": "biometeo.tendencias" }),
      el("p", { class: "bio-tenue", "data-i18n": "biometeo.tendencias_vacio" }),
    ]);
  }

  const visibles = snaps.slice(-DIAS_TENDENCIA);
  const fechas = visibles.map((s) => s.fecha);
  const presion = visibles.map((s) => s.presion);
  const temp = visibles.map((s) => s.temperatura);
  const hum = visibles.map((s) => s.humedad);

  // Cambios bruscos de presión respecto al día anterior.
  const marcados = [];
  for (let i = 1; i < presion.length; i++) {
    if (presion[i] != null && presion[i - 1] != null &&
        Math.abs(presion[i] - presion[i - 1]) >= UMBRAL_PRESION) {
      marcados.push(i);
    }
  }

  // Título con la unidad al lado, p. ej. "Presión (hPa)".
  const bloque = (claveTitulo, unidad, svg, extra) => el("div", { class: "bio-grafica-bloque" }, [
    el("div", { class: "bio-grafica-cab" }, [
      el("h3", {}, [el("span", { "data-i18n": claveTitulo }), ` (${unidad})`]),
      extra || null,
    ]),
    svg,
  ]);

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "biometeo.tendencias" }),
    bloque("biometeo.presion", "hPa",
      graficaLineas(fechas, [{ color: "#61afef", valores: presion }], { marcados }),
      el("span", { class: "chip bio-chip-alerta", text: `${marcados.length} ${I18N.t("biometeo.cambios_bruscos")}` })),
    bloque("biometeo.temperatura", "°C",
      graficaLineas(fechas, [{ color: "#e5c07b", valores: temp }], { alto: 180 })),
    bloque("biometeo.humedad", "%",
      graficaLineas(fechas, [{ color: "#56b6c2", valores: hum }], { alto: 180 })),
  ]);
}

// --- Panel: registro rápido de síntomas ---
function panelRegistro(ubi) {
  const inFecha = el("input", { type: "date", value: estado.fechaReg, class: "bio-input" });

  const lista = el("datalist", { id: "bio-tipos" },
    TIPOS_SUGERIDOS.map((t) => el("option", { value: t })));
  const inTipo = el("input", {
    type: "text", class: "bio-input", list: "bio-tipos",
    "data-i18n-placeholder": "biometeo.tipo_ph",
  });

  const inInten = el("input", { type: "range", min: "0", max: "10", value: "5", class: "bio-range" });
  const valInten = el("span", { class: "bio-inten-val", text: "5" });
  inInten.addEventListener("input", () => { valInten.textContent = inInten.value; });

  const inNotas = el("input", { type: "text", class: "bio-input", "data-i18n-placeholder": "biometeo.notas_ph" });

  const btn = el("button", { class: "btn btn-primary", "data-i18n": "biometeo.agregar" });
  btn.addEventListener("click", async () => {
    const tipo = inTipo.value.trim();
    if (!tipo) { toast(I18N.t("biometeo.falta_tipo"), "error"); return; }
    estado.fechaReg = inFecha.value || hoyISO(ubi.tz);
    await DB.ejecutar(
      "INSERT INTO registros (fecha, tipo, intensidad, notas) VALUES (?,?,?,?)",
      [estado.fechaReg, tipo, Number(inInten.value), inNotas.value.trim()]
    );
    estado.tipo = tipo;
    toast(I18N.t("biometeo.registro_ok"));
    await render();
  });

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "biometeo.registrar" }),
    el("p", { class: "bio-tenue", "data-i18n": "biometeo.registrar_desc" }),
    lista,
    el("div", { class: "bio-form" }, [
      campoInline("biometeo.fecha", inFecha),
      campoInline("biometeo.tipo", inTipo),
      campoInline("biometeo.intensidad", el("div", { class: "bio-range-wrap" }, [inInten, valInten])),
      campoInline("biometeo.notas", inNotas),
    ]),
    el("div", { class: "acciones-fila" }, [btn]),
  ]);
}

function campoInline(claveLabel, control) {
  return el("div", { class: "bio-campo" }, [
    el("label", { "data-i18n": claveLabel }),
    control,
  ]);
}

// --- Panel: motor de correlación ---
function panelMotor(tipos) {
  const selTipo = el("select", { class: "bio-input" },
    tipos.length
      ? tipos.map((t) => el("option", { value: t, selected: t === estado.tipo ? "selected" : null }, [t]))
      : [el("option", { value: "" }, ["—"])]);
  selTipo.addEventListener("change", () => { estado.tipo = selTipo.value; renderAnalisis(); });

  const selVar = el("select", { class: "bio-input" },
    VARIABLES.map((v) => el("option", {
      value: v.id, selected: v.id === estado.variable ? "selected" : null,
    }, [I18N.t(v.i18n)])));
  selVar.addEventListener("change", () => { estado.variable = selVar.value; renderAnalisis(); });

  const btnEjemplo = el("button", { class: "btn", "data-i18n": "biometeo.datos_ejemplo" });
  btnEjemplo.addEventListener("click", async () => {
    if (!confirm(I18N.t("biometeo.ejemplo_confirmar"))) return;
    const r = await generarEjemplo();
    if (!r.ok) { toast(I18N.t("biometeo.ejemplo_sin_clima"), "error"); return; }
    estado.tipo = "migraña";
    toast(I18N.t("biometeo.ejemplo_ok"));
    await render();
  });

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "biometeo.motor" }),
    el("p", { class: "bio-tenue", "data-i18n": "biometeo.motor_desc" }),
    el("div", { class: "bio-form" }, [
      campoInline("biometeo.sintoma", selTipo),
      campoInline("biometeo.variable", selVar),
    ]),
    el("div", { class: "acciones-fila" }, [btnEjemplo]),
    el("div", { id: "bio-analisis", class: "bio-analisis" }),
  ]);
}

/* =================================================================
   Render del resultado del motor (3 capas)
   ================================================================= */

function renderAnalisis() {
  const cont = document.getElementById("bio-analisis");
  if (!cont) return;
  cont.innerHTML = "";

  if (!estado.tipo) {
    cont.appendChild(el("div", { class: "bio-vacio", "data-i18n": "biometeo.motor_sin_datos" }));
    I18N.aplicar(cont);
    return;
  }

  const varMeta = VARIABLES.find((v) => v.id === estado.variable);
  const res = analizar(estado.tipo, estado.variable);
  if (!res) {
    cont.appendChild(el("div", { class: "bio-vacio", "data-i18n": "biometeo.motor_sin_clima" }));
    I18N.aplicar(cont);
    return;
  }

  cont.appendChild(tarjetaCapa1(res.capa1, varMeta));
  cont.appendChild(tarjetaCapa2(res.capa2, varMeta));
  cont.appendChild(tarjetaCapa3(res.capa3, res.mejor, varMeta));
  cont.appendChild(el("p", { class: "bio-disclaimer", "data-i18n": "biometeo.nota_personal" }));
  I18N.aplicar(cont);
}

// Etiqueta de confianza + clase para atenuar muestras pobres.
function badgeConfianza(n) {
  const c = confiabilidad(n);
  return el("span", {
    class: `bio-badge bio-badge-${c.nivel}`,
    "data-i18n": `biometeo.conf_${c.nivel}`,
  });
}

// Capa 1: comparación de grupos (cambio de 24 h con vs. sin síntoma).
function tarjetaCapa1(c, varMeta) {
  const barra = (valor, ref, color) => {
    const max = Math.max(Math.abs(c.mediaA ?? 0), Math.abs(c.mediaB ?? 0), 1);
    const ancho = Math.min(100, (Math.abs(valor ?? 0) / max) * 100);
    return el("div", { class: "bio-barra" }, [
      el("div", { class: "bio-barra-fill", style: `width:${ancho}%;background:${color}` }),
    ]);
  };

  const insuf = !confiabilidad(c.nA).suficiente;

  return el("div", { class: `bio-card ${insuf ? "bio-atenuado" : ""}` }, [
    el("div", { class: "bio-card-cab" }, [
      el("h4", { "data-i18n": "biometeo.capa1" }),
      badgeConfianza(c.nA),
    ]),
    el("p", { class: "bio-card-sub", html:
      `${I18N.t("biometeo.capa1_desc").replace("{var}", `<b>${I18N.t(varMeta.i18n)}</b>`)}` }),
    el("div", { class: "bio-grupos" }, [
      grupoFila("biometeo.con_sintoma", c.mediaA, c.nA, "#e06c75", varMeta.unidad, barra(c.mediaA, null, "#e06c75")),
      grupoFila("biometeo.sin_sintoma", c.mediaB, c.nB, "#98c379", varMeta.unidad, barra(c.mediaB, null, "#98c379")),
    ]),
  ]);
}

function grupoFila(claveLabel, valor, n, color, unidad, barra) {
  return el("div", { class: "bio-grupo" }, [
    el("div", { class: "bio-grupo-cab" }, [
      el("span", { class: "circ-punto", style: `background:${color}` }),
      el("span", { "data-i18n": claveLabel }),
      el("span", { class: "bio-grupo-n", text: `n=${n}` }),
    ]),
    barra,
    el("div", { class: "bio-grupo-val", text: `${fmt(valor, 2)} ${unidad}` }),
  ]);
}

// Capa 2: coeficiente de Spearman del mismo día.
function tarjetaCapa2(r, varMeta) {
  const insuf = r.rho == null || !confiabilidad(r.n).suficiente;
  const rhoTxt = r.rho == null ? "—" : (r.rho > 0 ? "+" : "") + fmt(r.rho, 2);
  return el("div", { class: `bio-card ${insuf ? "bio-atenuado" : ""}` }, [
    el("div", { class: "bio-card-cab" }, [
      el("h4", { "data-i18n": "biometeo.capa2" }),
      badgeConfianza(r.n),
    ]),
    el("div", { class: "bio-rho-row" }, [
      el("div", { class: "bio-rho", text: rhoTxt }),
      el("div", { class: "bio-rho-meta" }, [
        el("div", { "data-i18n": `biometeo.fuerza_${fuerza(r.rho)}` }),
        el("div", { class: "bio-tenue", text: `n = ${r.n}` }),
      ]),
    ]),
  ]);
}

// Capa 3: tabla de desfases temporales.
function tarjetaCapa3(filas, mejor, varMeta) {
  const filasDom = filas.map((f) => {
    const insuf = f.rho == null || !confiabilidad(f.n).suficiente;
    const esMejor = mejor && f.variante === mejor.variante;
    const rhoTxt = f.rho == null ? "—" : (f.rho > 0 ? "+" : "") + fmt(f.rho, 2);
    return el("div", { class: `bio-lag ${insuf ? "bio-atenuado" : ""} ${esMejor ? "bio-lag-mejor" : ""}` }, [
      el("span", { class: "bio-lag-nombre", "data-i18n": `biometeo.lag_${f.variante}` }),
      el("span", { class: "bio-lag-rho", text: rhoTxt }),
      el("span", { class: "bio-lag-n", text: `n=${f.n}` }),
    ]);
  });

  return el("div", { class: "bio-card" }, [
    el("div", { class: "bio-card-cab" }, [
      el("h4", { "data-i18n": "biometeo.capa3" }),
    ]),
    el("p", { class: "bio-card-sub", "data-i18n": "biometeo.capa3_desc" }),
    el("div", { class: "bio-lags" }, filasDom),
    mejor
      ? el("p", { class: "bio-mejor", html:
          I18N.t("biometeo.capa3_mejor")
            .replace("{lag}", `<b>${I18N.t("biometeo.lag_" + mejor.variante)}</b>`)
            .replace("{rho}", `<b>${(mejor.rho > 0 ? "+" : "") + fmt(mejor.rho, 2)}</b>`)
            .replace("{n}", mejor.n) })
      : el("p", { class: "bio-tenue", "data-i18n": "biometeo.capa3_sin_mejor" }),
  ]);
}

/* =================================================================
   Contrato del módulo
   ================================================================= */

function cargarEstilos() {
  if (document.getElementById(CSS_ID)) return;
  document.head.appendChild(el("link", {
    id: CSS_ID, rel: "stylesheet", href: "js/modules/biometeo/biometeo.css",
  }));
}

export const Biometeo = {
  async montar(contenedor) {
    cargarEstilos();
    contenedorRef = contenedor;
    await render();
  },
  desmontar() {
    const link = document.getElementById(CSS_ID);
    if (link) link.remove();
    contenedorRef = null;
  },
};
