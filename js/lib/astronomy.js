/* ============================================================
   astronomy.js — Wrapper de Astronomy Engine
   -----------------------------------------------------------
   Encapsula la librería Astronomy Engine (efemérides solares).
   El resto de la app nunca la llama directamente: pide aquí los
   eventos del día y recibe objetos Date sencillos.

   La librería se carga de forma diferida desde CDN la primera
   vez que se necesita, para que el armazón de la app no dependa
   de esta descarga al arrancar.

   Referencia de altitudes de crepúsculo (grados bajo el horizonte):
     civil        -6
     náutico     -12
     astronómico -18
   El amanecer/atardecer usan el horizonte estándar con refracción.
   ============================================================ */

const CDN =
  "https://cdn.jsdelivr.net/npm/astronomy-engine@2.1.19/esm/astronomy.js";

let A = null; // instancia cacheada de la librería

async function cargar() {
  if (!A) A = await import(CDN);
  return A;
}

// Ejecuta una búsqueda que puede fallar (p. ej. sol de medianoche)
// devolviendo null en lugar de lanzar.
function seguro(fn) {
  try { return fn(); } catch { return null; }
}

// Extrae el Date de un evento de Astronomy Engine (AstroTime).
function fecha(ev) {
  return ev && ev.date instanceof Date ? ev.date : null;
}

/**
 * Calcula los eventos solares de un día completo.
 * @param {number} lat  latitud en grados
 * @param {number} lon  longitud en grados (oeste negativo)
 * @param {number} alt  altitud en metros
 * @param {Date}   dayStart  instante que representa el 00:00 local del día
 * @returns {Promise<object>} eventos como Date (o null si no ocurren)
 */
export async function efemeridesSolares(lat, lon, alt, dayStart) {
  const Ast = await cargar();
  const obs = new Ast.Observer(Number(lat), Number(lon), Number(alt) || 0);
  const t0 = Ast.MakeTime(dayStart);
  const SOL = Ast.Body.Sun;

  const SUBE = +1; // el sol asciende (mañana)
  const BAJA = -1; // el sol desciende (tarde)

  // Amanecer / atardecer (horizonte con refracción estándar).
  const amanecer  = seguro(() => Ast.SearchRiseSet(SOL, obs, SUBE, t0, 1));
  const atardecer = seguro(() => Ast.SearchRiseSet(SOL, obs, BAJA, t0, 1));

  // Mediodía solar: primer paso del Sol por el meridiano tras t0.
  const mediodia = seguro(() => Ast.SearchHourAngle(SOL, obs, 0, t0, +1).time);

  // Crepúsculos: cruces del Sol por -6, -12 y -18 grados.
  const crep = (dir, grados) =>
    seguro(() => Ast.SearchAltitude(SOL, obs, dir, t0, 1, grados));

  return {
    amanecer:         fecha(amanecer),
    atardecer:        fecha(atardecer),
    mediodia:         fecha(mediodia),
    civilAlba:        fecha(crep(SUBE, -6)),
    civilOcaso:       fecha(crep(BAJA, -6)),
    nauticoAlba:      fecha(crep(SUBE, -12)),
    nauticoOcaso:     fecha(crep(BAJA, -12)),
    astronomicoAlba:  fecha(crep(SUBE, -18)),
    astronomicoOcaso: fecha(crep(BAJA, -18)),
  };
}
