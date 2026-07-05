/* ============================================================
   chrono.js — Módulo de cronobiología aplicada (Fase 4)
   -----------------------------------------------------------
   Cruza el ciclo de luz local (efemérides de la Fase 1) con tu
   registro personal, con hora del día, de estados: energía,
   claridad, calma y hambre. A partir de TUS datos deriva tus
   ventanas para trabajo cognitivo profundo, ejercicio,
   meditación y comidas. No impone horarios: aprende de tu propio
   patrón y lo muestra con su tamaño de muestra.

   Reutiliza: efemeridesSolares (lib/astronomy), stats.js (media),
   Config, DB, I18N, ui/components. No modifica otros módulos.
   ============================================================ */

import { DB }     from "../../core/db.js";
import { I18N }   from "../../core/i18n.js";
import { Config } from "../../core/config.js";
import { el, toast } from "../../ui/components.js";
import { efemeridesSolares } from "../../lib/astronomy.js";
import { media } from "../../lib/stats.js";

const CSS_ID = "chrono-css";
const MIN = 60 * 1000;
const DIA = 24 * 60 * MIN;

// Cada actividad se deriva del estado personal asociado.
const ACTIVIDADES = [
  { id: "trabajo",    estado: "claridad", color: "#61afef", icono: "🧠", i18n: "crono.trabajo" },
  { id: "ejercicio",  estado: "energía",  color: "#98c379", icono: "🏃", i18n: "crono.ejercicio" },
  { id: "meditacion", estado: "calma",    color: "#c678dd", icono: "🧘", i18n: "crono.meditacion" },
  { id: "comidas",    estado: "hambre",   color: "#e5c07b", icono: "🍽️", i18n: "crono.comidas" },
];
// Estados que el usuario puede registrar (para el formulario).
const ESTADOS = ["energía", "claridad", "calma", "hambre"];

let contenedorRef = null;
let estado = { estadoSel: "energía", fechaReg: null, horaReg: null };

/* =================================================================
   Utilidades de fecha/hora local (zona configurada)
   ================================================================= */

function offsetMin(date, tz) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p = {};
  for (const { type, value } of dtf.formatToParts(date)) p[type] = value;
  const h = p.hour === "24" ? "00" : p.hour;
  const comoUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +h, +p.minute, +p.second);
  return (comoUTC - date.getTime()) / MIN;
}
function muroAUtc(y, mo, d, h, mi, tz) {
  const est = Date.UTC(y, mo - 1, d, h, mi);
  return new Date(est - offsetMin(new Date(est), tz) * MIN);
}
function hoyISO(tz) {
  const p = {};
  for (const { type, value } of new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date())) p[type] = value;
  return `${p.year}-${p.month}-${p.day}`;
}
function ahoraHHMM(tz) {
  const p = {};
  for (const { type, value } of new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date())) p[type] = value;
  return `${p.hour}:${p.minute}`;
}
const hh = (h) => `${String(h).padStart(2, "0")}:00`;

/* =================================================================
   Análisis: perfil por hora y mejor ventana
   ================================================================= */

// Media de intensidad por hora del día (solo registros con hora).
function perfilPorHora(estadoTipo) {
  const regs = DB.query(
    "SELECT fecha, intensidad FROM registros WHERE tipo = ? AND instr(fecha,'T') > 0",
    [estadoTipo]
  );
  const porHora = Array.from({ length: 24 }, () => []);
  for (const r of regs) {
    const h = parseInt(r.fecha.slice(11, 13), 10);
    if (h >= 0 && h < 24 && r.intensidad != null) porHora[h].push(r.intensidad);
  }
  return {
    medias: porHora.map((a) => (a.length ? media(a) : null)),
    conteos: porHora.map((a) => a.length),
    n: regs.length,
  };
}

// Mejor ventana: bloque contiguo por encima del promedio, en torno al pico.
function mejorVentana(medias) {
  const validas = medias
    .map((m, h) => ({ m, h }))
    .filter((x) => x.m != null);
  if (!validas.length) return null;

  const prom = media(validas.map((x) => x.m));
  const buenas = new Set(validas.filter((x) => x.m >= prom).map((x) => x.h));
  const pico = validas.reduce((a, b) => (b.m > a.m ? b : a)).h;

  let s = pico, e = pico;
  while (buenas.has(s - 1)) s--;
  while (buenas.has(e + 1)) e++;
  return { inicio: s, fin: e + 1, pico };
}

// Confianza simple por número de registros del estado.
function confianza(n) {
  if (n < 8) return { nivel: "insuficiente", ok: false };
  if (n < 20) return { nivel: "baja", ok: true };
  if (n < 40) return { nivel: "media", ok: true };
  return { nivel: "alta", ok: true };
}

// Devuelve el análisis por actividad.
function analizarActividades() {
  return ACTIVIDADES.map((a) => {
    const perfil = perfilPorHora(a.estado);
    return { ...a, perfil, ventana: mejorVentana(perfil.medias) };
  });
}

/* =================================================================
   Línea de tiempo del día con las ventanas superpuestas
   ================================================================= */

const ANCHO = 1000, PADL = 44;
const Xh = (h) => PADL + (h / 24) * (ANCHO - PADL);

function construirTimeline(ev, analisis, dayStart) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${ANCHO} 196`);
  svg.setAttribute("class", "chr-timeline");
  const crear = (t, a) => { const n = document.createElementNS(ns, t); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); return n; };

  const Xd = (d) => d == null ? null : PADL + Math.max(0, Math.min(1, (d - dayStart) / DIA)) * (ANCHO - PADL);

  // Gradiente diurno.
  const defs = crear("defs", {});
  const g = crear("linearGradient", { id: "chrDia", x1: "0", x2: "1", y1: "0", y2: "0" });
  g.appendChild(crear("stop", { offset: "0%", "stop-color": "#e0975a" }));
  g.appendChild(crear("stop", { offset: "50%", "stop-color": "#e5c07b" }));
  g.appendChild(crear("stop", { offset: "100%", "stop-color": "#e0975a" }));
  defs.appendChild(g); svg.appendChild(defs);

  const COL = { noche: "#181c24", astro: "#232c42", nautico: "#31476b", civil: "#4a6f9c" };
  const tramo = (a, b, color) => {
    if (a == null || b == null || b <= a) return;
    svg.appendChild(crear("rect", { x: a, y: 14, width: b - a, height: 40, fill: color }));
  };
  svg.appendChild(crear("rect", { x: PADL, y: 14, width: ANCHO - PADL, height: 40, fill: COL.noche }));
  tramo(Xd(ev.astronomicoAlba) ?? PADL, Xd(ev.nauticoAlba), COL.astro);
  tramo(Xd(ev.nauticoAlba), Xd(ev.civilAlba), COL.nautico);
  tramo(Xd(ev.civilAlba), Xd(ev.amanecer), COL.civil);
  tramo(Xd(ev.amanecer), Xd(ev.atardecer), "url(#chrDia)");
  tramo(Xd(ev.atardecer), Xd(ev.civilOcaso), COL.civil);
  tramo(Xd(ev.civilOcaso), Xd(ev.nauticoOcaso), COL.nautico);
  tramo(Xd(ev.nauticoOcaso), Xd(ev.astronomicoOcaso), COL.astro);

  // Marcadores amanecer/atardecer.
  for (const d of [ev.amanecer, ev.atardecer]) {
    const x = Xd(d); if (x == null) continue;
    svg.appendChild(crear("line", { x1: x, x2: x, y1: 10, y2: 58, stroke: "#fff", "stroke-width": 1.5, "stroke-opacity": "0.7" }));
  }

  // Filas de actividad (una por actividad, banda = su ventana).
  analisis.forEach((a, i) => {
    const y = 66 + i * 22;
    const emoji = crear("text", { x: 8, y: y + 12, "font-size": "14" });
    emoji.textContent = a.icono; svg.appendChild(emoji);
    svg.appendChild(crear("rect", { x: PADL, y, width: ANCHO - PADL, height: 15, rx: 4, fill: "#21252b" }));
    if (a.ventana) {
      const x0 = Xh(a.ventana.inicio), x1 = Xh(a.ventana.fin);
      svg.appendChild(crear("rect", { x: x0, y, width: Math.max(3, x1 - x0), height: 15, rx: 4, fill: a.color, "fill-opacity": "0.85" }));
    }
  });

  // Marcas de hora.
  for (let h = 0; h <= 24; h += 3) {
    const x = Xh(h);
    svg.appendChild(crear("line", { x1: x, x2: x, y1: 160, y2: 166, stroke: "#5c6370", "stroke-width": 1 }));
    const t = crear("text", { x, y: 182, fill: "#5c6370", "font-size": "12", "text-anchor": h === 0 ? "start" : h === 24 ? "end" : "middle" });
    t.textContent = `${String(h).padStart(2, "0")}h`;
    svg.appendChild(t);
  }
  return svg;
}

/* =================================================================
   Vista
   ================================================================= */

async function render() {
  const ubi = Config.getUbicacion();
  if (!estado.fechaReg) estado.fechaReg = hoyISO(ubi.tz);
  if (!estado.horaReg) estado.horaReg = ahoraHHMM(ubi.tz);

  // Ciclo de luz de hoy para el fondo de la línea de tiempo.
  const [y, m, d] = hoyISO(ubi.tz).split("-").map(Number);
  const dayStart = muroAUtc(y, m, d, 0, 0, ubi.tz);
  let ev = {};
  try { ev = await efemeridesSolares(ubi.lat, ubi.lon, ubi.alt, dayStart); } catch (e) { console.error(e); }

  const analisis = analizarActividades();

  const raiz = el("div", { class: "contenido" }, [
    el("div", { class: "vista-header" }, [
      el("h1", { "data-i18n": "crono.titulo" }),
      el("p", { "data-i18n": "crono.desc" }),
    ]),
    panelRegistro(ubi),
    panelVentanas(ev, analisis, dayStart),
    panelRespaldo(),
  ]);

  contenedorRef.innerHTML = "";
  contenedorRef.appendChild(raiz);
  I18N.aplicar(raiz);
}

// --- Registro con hora ---
function panelRegistro(ubi) {
  const selEstado = el("select", { class: "chr-input" },
    ESTADOS.map((s) => el("option", { value: s, selected: s === estado.estadoSel ? "selected" : null },
      [I18N.t(`crono.estado_${normaliza(s)}`)])));
  selEstado.addEventListener("change", () => { estado.estadoSel = selEstado.value; });

  const inFecha = el("input", { type: "date", class: "chr-input", value: estado.fechaReg });
  const inHora = el("input", { type: "time", class: "chr-input", value: estado.horaReg });

  const inInten = el("input", { type: "range", min: "0", max: "10", value: "5", class: "chr-range" });
  const valInten = el("span", { class: "chr-inten-val", text: "5" });
  inInten.addEventListener("input", () => { valInten.textContent = inInten.value; });

  const btn = el("button", { class: "btn btn-primary", "data-i18n": "crono.agregar" });
  btn.addEventListener("click", async () => {
    estado.estadoSel = selEstado.value;
    estado.fechaReg = inFecha.value || hoyISO(ubi.tz);
    estado.horaReg = inHora.value || ahoraHHMM(ubi.tz);
    const fechaHora = `${estado.fechaReg}T${estado.horaReg}`;
    await DB.ejecutar(
      "INSERT INTO registros (fecha, tipo, intensidad, notas) VALUES (?,?,?,?)",
      [fechaHora, selEstado.value, Number(inInten.value), ""]
    );
    toast(I18N.t("crono.registro_ok"));
    await render();
  });

  return el("div", { class: "panel" }, [
    el("h2", { "data-i18n": "crono.registrar" }),
    el("p", { class: "chr-tenue", "data-i18n": "crono.registrar_desc" }),
    el("div", { class: "chr-form" }, [
      campo("crono.estado", selEstado),
      campo("crono.fecha", inFecha),
      campo("crono.hora", inHora),
      campo("crono.intensidad", el("div", { class: "chr-range-wrap" }, [inInten, valInten])),
    ]),
    el("div", { class: "acciones-fila" }, [btn]),
  ]);
}

function campo(claveLabel, control) {
  return el("div", { class: "chr-campo" }, [el("label", { "data-i18n": claveLabel }), control]);
}

// --- Ventanas: línea de tiempo + tarjetas por actividad ---
function panelVentanas(ev, analisis, dayStart) {
  const hayDatos = analisis.some((a) => a.perfil.n > 0);

  const cuerpo = [
    construirTimeline(ev, analisis, dayStart),
    el("div", { class: "chr-leyenda" }, [
      leyendaLuz("#e5c07b", "circadiano.dia"),
      leyendaLuz("#4a6f9c", "circadiano.civil"),
      leyendaLuz("#31476b", "circadiano.nautico"),
      leyendaLuz("#181c24", "circadiano.noche"),
    ]),
    el("div", { class: "chr-cards" }, analisis.map(tarjetaActividad)),
  ];

  if (!hayDatos) {
    cuerpo.push(el("p", { class: "chr-vacio", "data-i18n": "crono.sin_datos" }));
  }

  return el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "crono.ventanas" }),
    el("p", { class: "chr-tenue", "data-i18n": "crono.ventanas_desc" }),
    ...cuerpo,
  ]);
}

function leyendaLuz(color, clave) {
  return el("span", { class: "chr-leyenda-item" }, [
    el("span", { class: "chr-punto", style: `background:${color}` }),
    el("span", { "data-i18n": clave }),
  ]);
}

function tarjetaActividad(a) {
  const conf = confianza(a.perfil.n);
  const rango = a.ventana ? `${hh(a.ventana.inicio)} – ${hh(a.ventana.fin)}` : "—";

  // Franja de 24 celdas coloreadas por intensidad media horaria.
  const strip = el("div", { class: "chr-strip" },
    a.perfil.medias.map((mHora, h) => {
      const dentro = a.ventana && h >= a.ventana.inicio && h < a.ventana.fin;
      const op = mHora == null ? 0 : Math.max(0.12, mHora / 10);
      return el("div", {
        class: `chr-cell ${dentro ? "chr-cell-in" : ""}`,
        style: `background:${mHora == null ? "transparent" : a.color}; opacity:${mHora == null ? 1 : op}`,
        title: `${hh(h)} · n=${a.perfil.conteos[h]}`,
      });
    }));

  return el("div", { class: `chr-card ${conf.ok ? "" : "chr-atenuado"}`, style: `border-left-color:${a.color}` }, [
    el("div", { class: "chr-card-cab" }, [
      el("span", { class: "chr-card-icono", text: a.icono }),
      el("span", { class: "chr-card-titulo", "data-i18n": a.i18n }),
      el("span", { class: `chr-badge chr-badge-${conf.nivel}`, "data-i18n": `crono.conf_${conf.nivel}` }),
    ]),
    el("div", { class: "chr-card-rango", text: rango }),
    strip,
    el("div", { class: "chr-card-sub" }, [
      el("span", { class: "chr-tenue", "data-i18n": "crono.basado_en" }),
      el("span", { class: "chr-tenue", text: ` ${a.perfil.n} ` }),
      el("span", { class: "chr-tenue", "data-i18n": "crono.registros_estado" }),
    ]),
  ]);
}

// --- Respaldo ---
function panelRespaldo() {
  return el("div", { class: "panel chr-respaldo", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "crono.respaldo" }),
    el("p", { class: "chr-tenue", "data-i18n": "crono.respaldo_desc" }),
  ]);
}

// Normaliza el nombre de estado a clave i18n (sin acentos).
function normaliza(s) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/* =================================================================
   Contrato del módulo
   ================================================================= */

function cargarEstilos() {
  if (document.getElementById(CSS_ID)) return;
  document.head.appendChild(el("link", {
    id: CSS_ID, rel: "stylesheet", href: "js/modules/chrono/chrono.css",
  }));
}

export const Chrono = {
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
