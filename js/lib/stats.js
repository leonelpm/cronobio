/* ============================================================
   stats.js — Funciones estadísticas del motor de correlación
   -----------------------------------------------------------
   Aritmética y estadística ligera que corre en el navegador.
   Reutilizable por cualquier módulo que cruce el registro
   personal con las variables ambientales.

   Piezas:
     media, mediana, desviacion  -> descriptivos básicos
     rangos                       -> rangos con empates promediados
     spearman                     -> correlación de rango (robusta)
     compararGrupos               -> capa 1 del motor
     confiabilidad                -> cuidado estadístico por tamaño n
     fuerza                       -> etiqueta cualitativa del coeficiente

   Se usa Spearman (no Pearson) porque no asume linealidad y
   tolera escalas subjetivas como la intensidad de 0 a 10.
   ============================================================ */

// --- Descriptivos ------------------------------------------------

export function media(arr) {
  const v = limpio(arr);
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

export function mediana(arr) {
  const v = limpio(arr).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function desviacion(arr) {
  const v = limpio(arr);
  if (v.length < 2) return null;
  const m = media(v);
  const s = v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1);
  return Math.sqrt(s);
}

// Quita nulos y NaN.
function limpio(arr) {
  return arr.filter((x) => x != null && !Number.isNaN(x));
}

// --- Rangos (para Spearman), con empates promediados -------------

export function rangos(arr) {
  const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(arr.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const rangoProm = (i + j) / 2 + 1; // rango medio, base 1
    for (let k = i; k <= j; k++) r[idx[k][1]] = rangoProm;
    i = j + 1;
  }
  return r;
}

// --- Pearson (usado internamente sobre los rangos) ---------------

function pearson(x, y) {
  const n = x.length;
  if (n < 2) return NaN;
  const mx = media(x), my = media(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx, dy = y[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return 0;
  return sxy / Math.sqrt(sxx * syy);
}

/**
 * Correlación de Spearman entre dos series pareadas.
 * Empareja solo las posiciones donde ambas tienen dato.
 * @returns {{rho: (number|null), n: number}}
 */
export function spearman(xs, ys) {
  const px = [], py = [];
  const n = Math.min(xs.length, ys.length);
  for (let i = 0; i < n; i++) {
    const a = xs[i], b = ys[i];
    if (a != null && b != null && !Number.isNaN(a) && !Number.isNaN(b)) {
      px.push(a); py.push(b);
    }
  }
  if (px.length < 3) return { rho: null, n: px.length };
  const rho = pearson(rangos(px), rangos(py));
  return { rho, n: px.length };
}

/**
 * Capa 1 del motor: compara una variable entre dos grupos de días
 * (por ejemplo, días con síntoma vs. días sin síntoma).
 * @returns descriptivos de cada grupo y la diferencia de medias.
 */
export function compararGrupos(grupoA, grupoB) {
  const a = limpio(grupoA), b = limpio(grupoB);
  const mA = media(a), mB = media(b);
  return {
    nA: a.length, nB: b.length,
    mediaA: mA, mediaB: mB,
    medianaA: mediana(a), medianaB: mediana(b),
    diferencia: mA != null && mB != null ? mA - mB : null,
  };
}

/**
 * Cuidado estadístico: clasifica la confianza según el tamaño de
 * muestra. Por debajo del umbral, un hallazgo no debe presentarse
 * como firme.
 */
export function confiabilidad(n) {
  if (n < 10) return { nivel: "insuficiente", suficiente: false };
  if (n < 20) return { nivel: "baja", suficiente: true };
  if (n < 40) return { nivel: "media", suficiente: true };
  return { nivel: "alta", suficiente: true };
}

// Etiqueta cualitativa de la fuerza de una correlación.
export function fuerza(rho) {
  if (rho == null) return "nula";
  const a = Math.abs(rho);
  if (a < 0.1) return "nula";
  if (a < 0.3) return "debil";
  if (a < 0.5) return "moderada";
  return "fuerte";
}
