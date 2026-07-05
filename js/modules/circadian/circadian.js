/* ============================================================
   circadian.js — Módulo circadiano (Fase 1)
   -----------------------------------------------------------
   Calcula, para la ubicación configurada y la fecha elegida:
   amanecer, atardecer, mediodía solar, duración del día, los
   tres crepúsculos (civil, náutico, astronómico) y las ventanas
   recomendadas de luz matutina y de reducción de luz azul
   nocturna, derivadas del fotoperiodo local.

   Contrato de módulo (aislado en su carpeta):
     Circadiano.montar(contenedor)  -> pinta la vista
     Circadiano.desmontar()         -> limpia estilos e interfaz

   Reutiliza del núcleo:
     DB.getConfigTodo()   -> ubicación (lat, lon, alt, tz, nombre)
     I18N                 -> textos y traducción al vuelo
     efemeridesSolares()  -> lib/astronomy.js
     el(), toast()        -> ui/components.js
   ============================================================ */

import { DB }   from "../../core/db.js";
import { I18N } from "../../core/i18n.js";
import { el }   from "../../ui/components.js";
import { efemeridesSolares } from "../../lib/astronomy.js";

const CSS_ID = "circadian-css"; // id del <link> de estilos del módulo
const MIN = 60 * 1000;          // un minuto en milisegundos
const DIA = 24 * 60 * MIN;      // un día en milisegundos

let fechaActual = null; // 'YYYY-MM-DD' seleccionada
let contenedorRef = null;

/* =================================================================
   Utilidades de zona horaria
   Convierten entre la "hora de pared" local de la ubicación y los
   instantes UTC absolutos, usando la zona horaria IANA configurada.
   Así los cálculos son correctos aunque la ubicación esté en otra
   zona distinta a la del navegador.
   ================================================================= */

// Minutos que la zona `tz` va adelantada respecto a UTC en ese instante.
function offsetMinutos(date, tz) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p = {};
  for (const { type, value } of dtf.formatToParts(date)) p[type] = value;
  const hora = p.hour === "24" ? "00" : p.hour; // normaliza medianoche
  const comoUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +hora, +p.minute, +p.second);
  return (comoUTC - date.getTime()) / MIN;
}

// Instante UTC correspondiente a una hora de pared local en `tz`.
function muroAUtc(y, mo, d, h, mi, tz) {
  const estimado = Date.UTC(y, mo - 1, d, h, mi);
  const off = offsetMinutos(new Date(estimado), tz);
  return new Date(estimado - off * MIN);
}

// Fecha 'YYYY-MM-DD' de hoy según la zona `tz`.
function hoyEnTz(tz) {
  const p = {};
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  });
  for (const { type, value } of dtf.formatToParts(new Date())) p[type] = value;
  return `${p.year}-${p.month}-${p.day}`;
}

// Formatea un instante como hora local 'HH:MM' en `tz`.
function horaLocal(date, tz) {
  if (!date) return "—";
  return new Intl.DateTimeFormat("es", {
    timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(date);
}

// Suma/resta días a una cadena 'YYYY-MM-DD'.
function desplazarFecha(cadena, dias) {
  const [y, m, d] = cadena.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  base.setUTCDate(base.getUTCDate() + dias);
  return base.toISOString().slice(0, 10);
}

// Duración legible entre dos instantes: "10h 24m".
function duracion(a, b) {
  if (!a || !b) return "—";
  const min = Math.round((b - a) / MIN);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

/* =================================================================
   Ventanas de luz derivadas del fotoperiodo
   - Luz matutina: desde el amanecer, durante ~15% del fotoperiodo
     (acotado entre 60 y 120 min). Momento ideal para buscar luz
     solar directa y anclar el ritmo circadiano.
   - Reducción de luz azul: desde el atardecer, durante ~20% del
     fotoperiodo (acotado entre 120 y 180 min). Ventana para
     atenuar pantallas y luces frías.
   ================================================================= */

function ventanasLuz(amanecer, atardecer) {
  if (!amanecer || !atardecer) return { matutina: null, nocturna: null };
  const fotoperiodo = atardecer - amanecer;

  const durMat = Math.min(120 * MIN, Math.max(60 * MIN, fotoperiodo * 0.15));
  const durNoc = Math.min(180 * MIN, Math.max(120 * MIN, fotoperiodo * 0.20));

  return {
    matutina: { inicio: amanecer, fin: new Date(+amanecer + durMat) },
    nocturna: { inicio: atardecer, fin: new Date(+atardecer + durNoc) },
  };
}

/* =================================================================
   Línea de tiempo del día (SVG)
   Un lienzo de 24 horas. La franja superior colorea las fases de
   luz; la inferior resalta las ventanas recomendadas.
   ================================================================= */

const ANCHO = 1000; // unidades del viewBox (se escala al contenedor)

// Convierte un instante a coordenada X (0..ANCHO) dentro del día local.
function coordX(date, dayStart) {
  if (!date) return null;
  const frac = Math.max(0, Math.min(1, (date - dayStart) / DIA));
  return frac * ANCHO;
}

function construirTimeline(ev, ventanas, dayStart, tz) {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${ANCHO} 150`);
  svg.setAttribute("class", "circ-timeline");
  svg.setAttribute("preserveAspectRatio", "none");

  const crear = (tag, attrs) => {
    const n = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };

  // Gradiente cálido para la franja diurna.
  const defs = crear("defs", {});
  const grad = crear("linearGradient", { id: "gradDia", x1: "0", x2: "1", y1: "0", y2: "0" });
  grad.appendChild(crear("stop", { offset: "0%",   "stop-color": "#e0975a" }));
  grad.appendChild(crear("stop", { offset: "50%",  "stop-color": "#e5c07b" }));
  grad.appendChild(crear("stop", { offset: "100%", "stop-color": "#e0975a" }));
  defs.appendChild(grad);
  svg.appendChild(defs);

  // Límites (en X) de cada tramo de la franja de fases.
  const x = (d) => coordX(d, dayStart);
  const tramos = [];
  const push = (desde, hasta, color) => {
    if (desde == null || hasta == null || hasta <= desde) return;
    tramos.push({ desde, hasta, color });
  };

  const COL = {
    noche:   "#181c24",
    astro:   "#232c42",
    nautico: "#31476b",
    civil:   "#4a6f9c",
  };

  // De medianoche al amanecer, encadenando crepúsculos.
  push(0, x(ev.astronomicoAlba), COL.noche);
  push(x(ev.astronomicoAlba), x(ev.nauticoAlba), COL.astro);
  push(x(ev.nauticoAlba), x(ev.civilAlba), COL.nautico);
  push(x(ev.civilAlba), x(ev.amanecer), COL.civil);
  // Día.
  push(x(ev.amanecer), x(ev.atardecer), "url(#gradDia)");
  // Del atardecer a medianoche.
  push(x(ev.atardecer), x(ev.civilOcaso), COL.civil);
  push(x(ev.civilOcaso), x(ev.nauticoOcaso), COL.nautico);
  push(x(ev.nauticoOcaso), x(ev.astronomicoOcaso), COL.astro);
  push(x(ev.astronomicoOcaso), ANCHO, COL.noche);

  // Fondo base por si algún tramo queda sin cubrir (latitudes extremas).
  svg.appendChild(crear("rect", { x: 0, y: 14, width: ANCHO, height: 64, fill: COL.noche }));
  for (const t of tramos) {
    svg.appendChild(crear("rect", {
      x: t.desde, y: 14, width: t.hasta - t.desde, height: 64, fill: t.color,
    }));
  }

  // Marcadores verticales: amanecer, mediodía, atardecer.
  const marcador = (d, color) => {
    const cx = x(d);
    if (cx == null) return;
    svg.appendChild(crear("line", {
      x1: cx, x2: cx, y1: 10, y2: 82, stroke: color, "stroke-width": 2,
    }));
  };
  marcador(ev.amanecer, "#ffffff");
  marcador(ev.mediodia, "#e5c07b");
  marcador(ev.atardecer, "#ffffff");

  // Franja inferior: ventanas recomendadas.
  const banda = (v, color) => {
    if (!v) return;
    const x0 = x(v.inicio), x1 = x(v.fin);
    if (x0 == null || x1 == null) return;
    svg.appendChild(crear("rect", {
      x: x0, y: 92, width: Math.max(2, x1 - x0), height: 24, rx: 5,
      fill: color, "fill-opacity": "0.85",
    }));
  };
  banda(ventanas.matutina, "#98c379"); // verde: luz matutina
  banda(ventanas.nocturna, "#c678dd"); // morado: reducir luz azul

  // Marcas de hora cada 3 h.
  for (let h = 0; h <= 24; h += 3) {
    const cx = (h / 24) * ANCHO;
    svg.appendChild(crear("line", {
      x1: cx, x2: cx, y1: 120, y2: 128,
      stroke: "#5c6370", "stroke-width": 1,
    }));
    const txt = crear("text", {
      x: cx, y: 144, fill: "#5c6370", "font-size": "13",
      "text-anchor": h === 0 ? "start" : h === 24 ? "end" : "middle",
    });
    txt.textContent = `${String(h).padStart(2, "0")}h`;
    svg.appendChild(txt);
  }

  return svg;
}

/* =================================================================
   Construcción de la vista
   ================================================================= */

// Fila de dato: etiqueta + valor.
function filaDato(claveLabel, valor, colorPunto) {
  return el("div", { class: "circ-dato" }, [
    colorPunto
      ? el("span", { class: "circ-punto", style: `background:${colorPunto}` })
      : null,
    el("span", { class: "circ-dato-label", "data-i18n": claveLabel }),
    el("span", { class: "circ-dato-valor", text: valor }),
  ]);
}

// Tarjeta de un crepúsculo con su alba y su ocaso.
function tarjetaCrepusculo(claveTipo, alba, ocaso, color, tz) {
  return el("div", { class: "circ-crep" }, [
    el("div", { class: "circ-crep-cab" }, [
      el("span", { class: "circ-punto", style: `background:${color}` }),
      el("span", { "data-i18n": claveTipo }),
    ]),
    el("div", { class: "circ-crep-horas" }, [
      el("span", {}, [el("span", { class: "circ-mini", "data-i18n": "circadiano.alba" }), ` ${horaLocal(alba, tz)}`]),
      el("span", {}, [el("span", { class: "circ-mini", "data-i18n": "circadiano.ocaso" }), ` ${horaLocal(ocaso, tz)}`]),
    ]),
  ]);
}

async function render() {
  const cfg = DB.getConfigTodo();
  const tz = cfg.zona_horaria || "UTC";
  const lat = cfg.latitud, lon = cfg.longitud, alt = cfg.altitud;

  // Inicio del día local (00:00) como instante UTC.
  const [y, m, d] = fechaActual.split("-").map(Number);
  const dayStart = muroAUtc(y, m, d, 0, 0, tz);

  const ev = await efemeridesSolares(lat, lon, alt, dayStart);
  const ventanas = ventanasLuz(ev.amanecer, ev.atardecer);

  // --- Controles: fecha, navegación por día, ubicación ---
  const inputFecha = el("input", { type: "date", id: "circ-fecha", value: fechaActual });
  inputFecha.addEventListener("change", () => {
    fechaActual = inputFecha.value || hoyEnTz(tz);
    repintar();
  });
  const navDia = (dias) => () => { fechaActual = desplazarFecha(fechaActual, dias); repintar(); };

  const controles = el("div", { class: "circ-controles" }, [
    el("button", { class: "btn btn-icon", text: "‹", "data-i18n-title": "circadiano.dia_anterior", onClick: navDia(-1) }),
    inputFecha,
    el("button", { class: "btn btn-icon", text: "›", "data-i18n-title": "circadiano.dia_siguiente", onClick: navDia(1) }),
    el("button", { class: "btn", "data-i18n": "circadiano.hoy", onClick: () => { fechaActual = hoyEnTz(tz); repintar(); } }),
    el("span", { class: "chip", text: `📍 ${cfg.ubicacion_nombre || ""}` }),
  ]);

  // --- Panel con la línea de tiempo ---
  const panelTimeline = el("div", { class: "panel" }, [
    construirTimeline(ev, ventanas, dayStart, tz),
    el("div", { class: "circ-leyenda" }, [
      leyendaItem("#e5c07b", "circadiano.dia"),
      leyendaItem("#4a6f9c", "circadiano.civil"),
      leyendaItem("#31476b", "circadiano.nautico"),
      leyendaItem("#232c42", "circadiano.astronomico"),
      leyendaItem("#181c24", "circadiano.noche"),
    ]),
  ]);

  // --- Panel de datos clave ---
  const panelDatos = el("div", { class: "panel circ-panel-datos" }, [
    el("h2", { "data-i18n": "circadiano.eventos" }),
    el("div", { class: "circ-datos-grid" }, [
      filaDato("circadiano.amanecer",  horaLocal(ev.amanecer, tz),  "#ffffff"),
      filaDato("circadiano.mediodia",  horaLocal(ev.mediodia, tz),  "#e5c07b"),
      filaDato("circadiano.atardecer", horaLocal(ev.atardecer, tz), "#ffffff"),
      filaDato("circadiano.duracion",  duracion(ev.amanecer, ev.atardecer)),
    ]),
  ]);

  // --- Panel de crepúsculos ---
  const panelCrep = el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "circadiano.crepusculos" }),
    el("div", { class: "circ-crep-grid" }, [
      tarjetaCrepusculo("circadiano.civil",        ev.civilAlba,        ev.civilOcaso,        "#4a6f9c", tz),
      tarjetaCrepusculo("circadiano.nautico",      ev.nauticoAlba,      ev.nauticoOcaso,      "#31476b", tz),
      tarjetaCrepusculo("circadiano.astronomico",  ev.astronomicoAlba,  ev.astronomicoOcaso,  "#232c42", tz),
    ]),
  ]);

  // --- Panel de ventanas de luz ---
  const panelVentanas = el("div", { class: "panel", style: "margin-top:20px" }, [
    el("h2", { "data-i18n": "circadiano.ventanas" }),
    el("div", { class: "circ-vent-grid" }, [
      tarjetaVentana("#98c379", "circadiano.luz_matutina", "circadiano.luz_matutina_desc", ventanas.matutina, tz),
      tarjetaVentana("#c678dd", "circadiano.luz_nocturna", "circadiano.luz_nocturna_desc", ventanas.nocturna, tz),
    ]),
  ]);

  const raiz = el("div", { class: "contenido" }, [
    el("div", { class: "vista-header" }, [
      el("h1", { "data-i18n": "circadiano.titulo" }),
      el("p", { "data-i18n": "circadiano.desc" }),
    ]),
    controles,
    panelTimeline,
    panelDatos,
    panelCrep,
    panelVentanas,
  ]);

  contenedorRef.innerHTML = "";
  contenedorRef.appendChild(raiz);
  I18N.aplicar(raiz);
}

function leyendaItem(color, clave) {
  return el("span", { class: "circ-leyenda-item" }, [
    el("span", { class: "circ-punto", style: `background:${color}` }),
    el("span", { "data-i18n": clave }),
  ]);
}

function tarjetaVentana(color, claveTitulo, claveDesc, ventana, tz) {
  const rango = ventana
    ? `${horaLocal(ventana.inicio, tz)} – ${horaLocal(ventana.fin, tz)}`
    : "—";
  return el("div", { class: "circ-vent", style: `border-left-color:${color}` }, [
    el("div", { class: "circ-vent-rango", text: rango }),
    el("div", { class: "circ-vent-titulo", "data-i18n": claveTitulo }),
    el("div", { class: "circ-vent-desc", "data-i18n": claveDesc }),
  ]);
}

// Repinta mostrando un estado de carga breve (las efemérides son async).
async function repintar() {
  try {
    await render();
  } catch (err) {
    console.error(err);
    contenedorRef.innerHTML =
      `<div class="contenido"><div class="panel" style="color:#e06c75">
         ${I18N.t("circadiano.error")}: ${err.message}
       </div></div>`;
  }
}

/* =================================================================
   Contrato del módulo
   ================================================================= */

function cargarEstilos() {
  if (document.getElementById(CSS_ID)) return;
  const link = el("link", {
    id: CSS_ID, rel: "stylesheet",
    href: "js/modules/circadian/circadian.css",
  });
  document.head.appendChild(link);
}

export const Circadiano = {
  async montar(contenedor) {
    cargarEstilos();
    contenedorRef = contenedor;
    const tz = DB.getConfig("zona_horaria") || "UTC";
    if (!fechaActual) fechaActual = hoyEnTz(tz);

    // Estado de carga mientras se descarga la librería y se calcula.
    contenedor.innerHTML =
      `<div class="contenido"><div class="circ-cargando" data-i18n="circadiano.calculando"></div></div>`;
    I18N.aplicar(contenedor);

    await repintar();
  },

  desmontar() {
    const link = document.getElementById(CSS_ID);
    if (link) link.remove();
    contenedorRef = null;
  },
};
