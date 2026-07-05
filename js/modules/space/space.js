/* ============================================================
   space.js — Módulo de clima espacial (Fase 3)
   -----------------------------------------------------------
   Consume NOAA SWPC (lib/noaa.js): índice Kp, viento solar
   (velocidad y densidad) y fulguraciones de rayos X. Guarda los
   agregados diarios en snapshots (kp, viento_solar,
   densidad_protones) para el motor de correlación, y ofrece la
   resonancia Schumann como registro manual (columna schumann).

   Visualiza series recientes de Kp y viento solar con marcadores
   de eventos, y reutiliza el analizador (lib/analysis.js) para
   correlacionar síntomas con las variables espaciales.

   Contrato aislado: Espacial.montar / .desmontar. No modifica
   otros módulos (solo se registra en el router).
   ============================================================ */

import { DB }   from "../../core/db.js";
import { I18N } from "../../core/i18n.js";
import { el, toast } from "../../ui/components.js";
import { graficaLineas } from "../../ui/charts.js";
import { confiabilidad, fuerza } from "../../lib/stats.js";
import { analizarVariable } from "../../lib/analysis.js";
import {
  fetchKp, fetchVientoSolar, fetchFulguraciones,
  kpDiarioMax, vientoDiarioMedia, nivelTormenta,
} from "../../lib/noaa.js";

const CSS_ID = "space-css";
const KP_TORMENTA = 5; // Kp >= 5 => tormenta geomagnética (escala G)

// Variables espaciales que el motor puede correlacionar.
const VARIABLES = [
  { id: "kp",                i18n: "espacial.var_kp" },
  { id: "viento_solar",      i18n: "espacial.var_viento" },
  { id: "densidad_protones", i18n: "espacial.var_densidad" },
  { id: "schumann",          i18n: "espacial.var_schumann" },
];

// Caché en memoria de las series descargadas (persiste entre montajes
// dentro de la misma sesión; los agregados diarios sí van a la base).
let cache = { kp: null, viento: null, flares: null, cargado: false };
let estado = { tipo: null, variable: "kp", fechaSchumann: null };
let contenedorRef = null;

/* =================================================================
   Utilidades
   ================================================================= */

const fmt = (x, d = 1) =>
  x == null || Number.isNaN(x) ? "—" : (Math.round(x * 10 ** d) / 10 ** d).toString();

const hoyUTC = () => new Date().toISOString().slice(0, 10);

// Reduce una serie larga a ~max puntos para graficar.
function submuestrear(arr, max = 120) {
  if (arr.length <= max) return arr;
  const paso = Math.ceil(arr.length / max);
  return arr.filter((_, i) => i % paso === 0);
}

// Color según la clase de fulguración (X > M > C).
function colorClase(clase) {
  const L = (clase || "")[0];
  return L === "X" ? "#e06c75" : L === "M" ? "#e5c07b" : L === "C" ? "#98c379" : "#5c6370";
}

/* =================================================================
   Acceso a datos
   ================================================================= */

// Upsert de columnas espaciales por fecha, preservando el resto.
function guardarSnapshotsEspacio(filas) {
  for (const f of filas) {
    const ex = DB.query("SELECT id FROM snapshots WHERE fecha = ?", [f.fecha]);
    if (ex.length) {
      const sets = [], vals = [];
      for (const c of ["kp", "viento_solar", "densidad_protones"]) {
        if (f[c] !== undefined) { sets.push(`${c}=?`); vals.push(f[c]); }
      }
      if (sets.length) {
        DB.run(`UPDATE snapshots SET ${sets.join(", ")} WHERE fecha=?`, [...vals, f.fecha]);
      }
    } else {
      DB.run(
        "INSERT INTO snapshots (fecha, kp, viento_solar, densidad_protones, fuente) VALUES (?,?,?,?,?)",
        [f.fecha, f.kp ?? null, f.viento_solar ?? null, f.densidad_protones ?? null, "noaa-swpc"]
      );
    }
  }
  return DB.guardar();
}

function guardarSchumann(fecha, valor) {
  const ex = DB.query("SELECT id FROM snapshots WHERE fecha = ?", [fecha]);
  if (ex.length) {
    return DB.ejecutar("UPDATE snapshots SET schumann=? WHERE fecha=?", [valor, fecha]);
  }
  return DB.ejecutar(
    "INSERT INTO snapshots (fecha, schumann, fuente) VALUES (?,?,?)",
    [fecha, valor, "manual"]
  );
}

function tiposRegistrados() {
  return DB.query("SELECT DISTINCT tipo FROM registros ORDER BY tipo")
    .map((r) => r.tipo).filter(Boolean);
}

/* =================================================================
   Sincronización con NOAA
   ================================================================= */

async function sincronizar() {
  const [kp, viento, flares] = await Promise.all([
    fetchKp(), fetchVientoSolar(), fetchFulguraciones(),
  ]);
  cache = { kp, viento, flares, cargado: true };

  // Agregados diarios -> snapshots (fusionando Kp y viento por fecha).
  const map = new Map();
  const put = (fecha, obj) => {
    const cur = map.get(fecha) || { fecha };
    Object.assign(cur, obj);
    map.set(fecha, cur);
  };
  kpDiarioMax(kp).forEach((r) => put(r.fecha, { kp: r.kp }));
  vientoDiarioMedia(viento).forEach((r) =>
    put(r.fecha, { viento_solar: r.viento_solar, densidad_protones: r.densidad_protones }));

  await guardarSnapshotsEspacio([...map.values()]);
}

/* =================================================================
   Vista
   ================================================================= */

async function render() {
  const tipos = tiposRegistrados();
  if (!estado.tipo) estado.tipo = tipos[0] || null;
  if (!estado.fechaSchumann) estado.fechaSchumann = hoyUTC();

  const hijos = [
    el("div", { class: "vista-header" }, [
      el("h1", { "data-i18n": "espacial.titulo" }),
      el("p", { "data-i18n": "espacial.desc" }),
    ]),
    panelSync(),
  ];

  if (cache.cargado) {
    hijos.push(panelKp(), panelViento(), panelFulguraciones());
  }
  hijos.push(panelSchumann(), panelCorrelacion(tipos));

  const raiz = el("div", { class: "contenido" }, hijos);
  contenedorRef.innerHTML = "";
  contenedorRef.appendChild(raiz);
  I18N.aplicar(raiz);
  renderAnalisis();
}

// --- Panel: sincronización ---
function panelSync() {
  const btn = el("button", { class: "btn btn-primary", "data-i18n": "espacial.sincronizar" });
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    const t = btn.textContent;
    btn.textContent = I18N.t("espacial.sincronizando");
    try {
      await sincronizar();
      toast(I18N.t("espacial.sync_ok"));
      await render();
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      btn.textContent = t;
      toast(I18N.t("espacial.sync_error"), "error");
    }
  });

  const estadoTxt = cache.cargado
    ? I18N.t("espacial.sync_ok")
    : I18N.t("espacial.sin_datos");

  return el("div", { class: "panel" }, [
    el("h2", { "data-i18n": "espacial.sync" }),
    el("p", { class: "sp-tenue", "data-i18n": "espacial.sync_desc" }),
    el("div", { class: "acciones-fila" }, [btn]),
    el("div", { class: "sp-info", text: estadoTxt }),
  ]);
}

// --- Panel: índice Kp ---
function panelKp() {
  const serie = cache.kp || [];
  const etiquetas = serie.map((k) => k.time);
  const valores = serie.map((k) => k.kp);
  const marcados = [];
  valores.forEach((v, i) => { if (v != null && v >= KP_TORMENTA) marcados.push(i); });

  const ultimo = [...serie].reverse().find((k) => k.kp != null);
  const nivel = ultimo ? nivelTormenta(ultimo.kp) : null;
  const chip = el("span", { class: `chip ${nivel ? "sp-chip-tormenta" : ""}` },
    [`Kp ${ultimo ? fmt(ultimo.kp, 2) : "—"}${nivel ? " · " + nivel : ""}`]);

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("div", { class: "sp-cab" }, [
      el("h2", {}, [el("span", { "data-i18n": "espacial.kp" }), " (0–9)"]),
      chip,
    ]),
    graficaLineas(etiquetas, [{ color: "#c678dd", valores }],
      { marcados, colorMarca: "#e06c75", formatoEtiqueta: (s) => s.slice(5, 10) }),
    el("p", { class: "sp-leyenda", "data-i18n": "espacial.kp_leyenda" }),
  ]);
}

// --- Panel: viento solar (velocidad y densidad) ---
function panelViento() {
  const serie = submuestrear(cache.viento || [], 130);
  const etiquetas = serie.map((v) => v.time);
  const fmtHora = (s) => s.slice(11, 16); // 'HH:MM'

  const ultimo = [...(cache.viento || [])].reverse().find((v) => v.speed != null);

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("div", { class: "sp-cab" }, [
      el("h2", { "data-i18n": "espacial.viento_solar" }),
      el("span", { class: "chip", text:
        `${ultimo ? fmt(ultimo.speed, 0) : "—"} km/s` }),
    ]),
    el("div", { class: "sp-grafica-bloque" }, [
      el("h3", {}, [el("span", { "data-i18n": "espacial.velocidad" }), " (km/s)"]),
      graficaLineas(etiquetas, [{ color: "#61afef", valores: serie.map((v) => v.speed) }],
        { alto: 180, formatoEtiqueta: fmtHora }),
    ]),
    el("div", { class: "sp-grafica-bloque" }, [
      el("h3", {}, [el("span", { "data-i18n": "espacial.densidad" }), " (p/cm³)"]),
      graficaLineas(etiquetas, [{ color: "#56b6c2", valores: serie.map((v) => v.density) }],
        { alto: 180, formatoEtiqueta: fmtHora }),
    ]),
  ]);
}

// --- Panel: fulguraciones ---
function panelFulguraciones() {
  const flares = (cache.flares || []).slice(0, 8);
  const cuerpo = flares.length
    ? flares.map((f) => el("div", { class: "sp-flare" }, [
        el("span", { class: "sp-flare-clase", style: `color:${colorClase(f.clase)}`, text: f.clase }),
        el("span", { class: "sp-flare-hora", text: (f.pico || "").slice(0, 16).replace("T", " ") + " UTC" }),
      ]))
    : [el("p", { class: "sp-tenue", "data-i18n": "espacial.sin_fulguraciones" })];

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "espacial.fulguraciones" }),
    el("div", { class: "sp-flares" }, cuerpo),
  ]);
}

// --- Panel: resonancia Schumann (manual) ---
function panelSchumann() {
  const inFecha = el("input", { type: "date", class: "sp-input", value: estado.fechaSchumann });
  const inValor = el("input", { type: "number", step: "0.01", class: "sp-input",
    "data-i18n-placeholder": "espacial.schumann_ph" });

  const btn = el("button", { class: "btn btn-primary", "data-i18n": "espacial.schumann_guardar" });
  btn.addEventListener("click", async () => {
    const valor = parseFloat(inValor.value);
    if (Number.isNaN(valor)) { toast(I18N.t("espacial.schumann_falta"), "error"); return; }
    estado.fechaSchumann = inFecha.value || hoyUTC();
    await guardarSchumann(estado.fechaSchumann, valor);
    inValor.value = "";
    toast(I18N.t("espacial.schumann_ok"));
    renderAnalisis();
  });

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "espacial.schumann" }),
    el("p", { class: "sp-tenue", "data-i18n": "espacial.schumann_desc" }),
    el("div", { class: "sp-form" }, [
      el("div", { class: "sp-campo" }, [el("label", { "data-i18n": "espacial.fecha" }), inFecha]),
      el("div", { class: "sp-campo" }, [el("label", { "data-i18n": "espacial.schumann_valor" }), inValor]),
    ]),
    el("div", { class: "acciones-fila" }, [btn]),
  ]);
}

// --- Panel: correlación (reutiliza lib/analysis.js) ---
function panelCorrelacion(tipos) {
  const selTipo = el("select", { class: "sp-input" },
    tipos.length
      ? tipos.map((t) => el("option", { value: t, selected: t === estado.tipo ? "selected" : null }, [t]))
      : [el("option", { value: "" }, ["—"])]);
  selTipo.addEventListener("change", () => { estado.tipo = selTipo.value; renderAnalisis(); });

  const selVar = el("select", { class: "sp-input" },
    VARIABLES.map((v) => el("option", {
      value: v.id, selected: v.id === estado.variable ? "selected" : null,
    }, [I18N.t(v.i18n)])));
  selVar.addEventListener("change", () => { estado.variable = selVar.value; renderAnalisis(); });

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "espacial.motor" }),
    el("p", { class: "sp-tenue", "data-i18n": "espacial.motor_desc" }),
    el("div", { class: "sp-form" }, [
      el("div", { class: "sp-campo" }, [el("label", { "data-i18n": "biometeo.sintoma" }), selTipo]),
      el("div", { class: "sp-campo" }, [el("label", { "data-i18n": "biometeo.variable" }), selVar]),
    ]),
    el("div", { id: "sp-analisis", class: "sp-analisis" }),
  ]);
}

/* =================================================================
   Resultado del motor (reutiliza claves i18n de biometeo)
   ================================================================= */

function renderAnalisis() {
  const cont = document.getElementById("sp-analisis");
  if (!cont) return;
  cont.innerHTML = "";

  if (!estado.tipo) {
    cont.appendChild(el("div", { class: "sp-vacio", "data-i18n": "espacial.motor_sin_datos" }));
    I18N.aplicar(cont);
    return;
  }
  const varMeta = VARIABLES.find((v) => v.id === estado.variable);
  const res = analizarVariable(estado.tipo, estado.variable);
  if (!res) {
    cont.appendChild(el("div", { class: "sp-vacio", "data-i18n": "espacial.motor_sin_var" }));
    I18N.aplicar(cont);
    return;
  }

  cont.appendChild(tarjetaCapa2(res.capa2));
  cont.appendChild(tarjetaCapa3(res.capa3, res.mejor));
  cont.appendChild(el("p", { class: "sp-disclaimer", "data-i18n": "biometeo.nota_personal" }));
  I18N.aplicar(cont);
}

function badge(n) {
  const c = confiabilidad(n);
  return el("span", { class: `sp-badge sp-badge-${c.nivel}`, "data-i18n": `biometeo.conf_${c.nivel}` });
}

function tarjetaCapa2(r) {
  const insuf = r.rho == null || !confiabilidad(r.n).suficiente;
  const rhoTxt = r.rho == null ? "—" : (r.rho > 0 ? "+" : "") + fmt(r.rho, 2);
  return el("div", { class: `sp-card ${insuf ? "sp-atenuado" : ""}` }, [
    el("div", { class: "sp-card-cab" }, [
      el("h4", { "data-i18n": "biometeo.capa2" }), badge(r.n),
    ]),
    el("div", { class: "sp-rho-row" }, [
      el("div", { class: "sp-rho", text: rhoTxt }),
      el("div", {}, [
        el("div", { "data-i18n": `biometeo.fuerza_${fuerza(r.rho)}` }),
        el("div", { class: "sp-tenue", text: `n = ${r.n}` }),
      ]),
    ]),
  ]);
}

function tarjetaCapa3(filas, mejor) {
  const filasDom = filas.map((f) => {
    const insuf = f.rho == null || !confiabilidad(f.n).suficiente;
    const esMejor = mejor && f.variante === mejor.variante;
    const rhoTxt = f.rho == null ? "—" : (f.rho > 0 ? "+" : "") + fmt(f.rho, 2);
    return el("div", { class: `sp-lag ${insuf ? "sp-atenuado" : ""} ${esMejor ? "sp-lag-mejor" : ""}` }, [
      el("span", { class: "sp-lag-nombre", "data-i18n": `biometeo.lag_${f.variante}` }),
      el("span", { class: "sp-lag-rho", text: rhoTxt }),
      el("span", { class: "sp-lag-n", text: `n=${f.n}` }),
    ]);
  });
  return el("div", { class: "sp-card" }, [
    el("div", { class: "sp-card-cab" }, [el("h4", { "data-i18n": "biometeo.capa3" })]),
    el("p", { class: "sp-card-sub", "data-i18n": "biometeo.capa3_desc" }),
    el("div", { class: "sp-lags" }, filasDom),
    mejor
      ? el("p", { class: "sp-mejor", html:
          I18N.t("biometeo.capa3_mejor")
            .replace("{lag}", `<b>${I18N.t("biometeo.lag_" + mejor.variante)}</b>`)
            .replace("{rho}", `<b>${(mejor.rho > 0 ? "+" : "") + fmt(mejor.rho, 2)}</b>`)
            .replace("{n}", mejor.n) })
      : el("p", { class: "sp-tenue", "data-i18n": "biometeo.capa3_sin_mejor" }),
  ]);
}

/* =================================================================
   Contrato del módulo
   ================================================================= */

function cargarEstilos() {
  if (document.getElementById(CSS_ID)) return;
  document.head.appendChild(el("link", {
    id: CSS_ID, rel: "stylesheet", href: "js/modules/space/space.css",
  }));
}

export const Espacial = {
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
