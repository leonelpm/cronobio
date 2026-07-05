/* ============================================================
   charts.js — Gráficas reutilizables (SVG, tema Atom One Dark)
   -----------------------------------------------------------
   Vive en el núcleo para que todos los módulos dibujen con el
   mismo estilo. De momento expone una gráfica de líneas temporal
   con marcadores de eventos, usada por biometeorología (Fase 2)
   y clima espacial (Fase 3).
   ============================================================ */

const NS = "http://www.w3.org/2000/svg";

function crear(tag, attrs = {}) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

/**
 * Gráfica de líneas sobre un eje de fechas.
 * @param {string[]} etiquetas   fechas 'YYYY-MM-DD' del eje X
 * @param {Array} series         [{ color, valores:[y|null], nombre }]
 * @param {object} opciones
 *    alto            alto del lienzo en unidades del viewBox (def. 260)
 *    marcados        índices a resaltar (ej. cambios bruscos)
 *    colorMarca      color de los puntos resaltados (def. rojo alerta)
 *    formatoEtiqueta función (etiqueta)->texto para el eje X (def. 'MM-DD')
 * @returns {SVGElement}
 */
export function graficaLineas(etiquetas, series, opciones = {}) {
  const ANCHO = 1000;
  const ALTO = opciones.alto ?? 260;
  const padL = 52, padR = 18, padT = 16, padB = 30;
  const plotW = ANCHO - padL - padR;
  const plotH = ALTO - padT - padB;
  const n = etiquetas.length;

  const svg = crear("svg", {
    viewBox: `0 0 ${ANCHO} ${ALTO}`,
    class: "grafica",
  });

  // --- Rango del eje Y a partir de todos los valores ---
  const todos = series.flatMap((s) => s.valores).filter((v) => v != null && !Number.isNaN(v));
  if (!todos.length) {
    const t = crear("text", { x: ANCHO / 2, y: ALTO / 2, fill: "#5c6370", "text-anchor": "middle", "font-size": "15" });
    t.textContent = "—";
    svg.appendChild(t);
    return svg;
  }
  let min = Math.min(...todos), max = Math.max(...todos);
  if (min === max) { min -= 1; max += 1; }
  const margen = (max - min) * 0.1;
  min -= margen; max += margen;

  const X = (i) => n <= 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW;
  const Y = (v) => padT + (1 - (v - min) / (max - min)) * plotH;

  // --- Rejilla horizontal + etiquetas del eje Y ---
  const LINEAS = 4;
  for (let k = 0; k <= LINEAS; k++) {
    const val = min + (k / LINEAS) * (max - min);
    const y = Y(val);
    svg.appendChild(crear("line", {
      x1: padL, x2: ANCHO - padR, y1: y, y2: y,
      stroke: "#3b4048", "stroke-width": 1,
    }));
    const t = crear("text", {
      x: padL - 8, y: y + 4, fill: "#5c6370", "font-size": "12", "text-anchor": "end",
    });
    t.textContent = Math.round(val * 10) / 10;
    svg.appendChild(t);
  }

  // --- Etiquetas del eje X (unas pocas para no saturar) ---
  const fmtX = opciones.formatoEtiqueta || ((s) => s.slice(5)); // por defecto 'MM-DD'
  const paso = Math.max(1, Math.ceil(n / 6));
  for (let i = 0; i < n; i += paso) {
    const t = crear("text", {
      x: X(i), y: ALTO - 8, fill: "#5c6370", "font-size": "12", "text-anchor": "middle",
    });
    t.textContent = fmtX(etiquetas[i]);
    svg.appendChild(t);
  }

  // --- Líneas de cada serie ---
  for (const serie of series) {
    let d = "";
    let arrancado = false;
    serie.valores.forEach((v, i) => {
      if (v == null || Number.isNaN(v)) { arrancado = false; return; }
      d += `${arrancado ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)} `;
      arrancado = true;
    });
    svg.appendChild(crear("path", {
      d, fill: "none", stroke: serie.color,
      "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round",
    }));
  }

  // --- Marcadores de eventos (p. ej. cambios bruscos de presión) ---
  const marcados = opciones.marcados ?? [];
  const colorMarca = opciones.colorMarca ?? "#e06c75";
  const serieRef = series[0];
  for (const i of marcados) {
    const v = serieRef?.valores[i];
    if (v == null) continue;
    svg.appendChild(crear("line", {
      x1: X(i), x2: X(i), y1: padT, y2: padT + plotH,
      stroke: colorMarca, "stroke-width": 1, "stroke-dasharray": "3 3", "stroke-opacity": "0.5",
    }));
    svg.appendChild(crear("circle", {
      cx: X(i), cy: Y(v), r: 4, fill: colorMarca,
      stroke: "#21252b", "stroke-width": 1.5,
    }));
  }

  return svg;
}
