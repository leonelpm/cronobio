/* ============================================================
   analysis.js — Analizador de correlación reutilizable
   -----------------------------------------------------------
   Capa de alto nivel sobre stats.js: alinea el registro personal
   (tabla registros) con cualquier columna ambiental de la tabla
   snapshots y devuelve el resultado en las tres capas del motor.

   Lo usa el módulo de clima espacial para correlacionar síntomas
   con Kp, viento solar, densidad de protones o Schumann, sin
   duplicar la estadística ni tocar otros módulos.

   La intensidad del síntoma es 0 en los días sin registro. El eje
   diario es continuo, para que los desfases de 24/48 h sean reales.
   ============================================================ */

import { DB } from "../core/db.js";
import { spearman, compararGrupos, confiabilidad } from "./stats.js";

// Columnas de snapshots que se pueden analizar (lista blanca: evita
// inyección al interpolar el nombre de columna en el SQL).
const COLUMNAS_VALIDAS = new Set([
  "presion", "temperatura", "humedad",
  "kp", "viento_solar", "densidad_protones", "schumann",
]);

export const VARIANTES = ["mismo_dia", "un_dia", "dos_dias", "cambio_24h", "cambio_48h"];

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

/**
 * Analiza un síntoma frente a una columna ambiental.
 * @param {string} tipo     tipo de síntoma en la tabla registros
 * @param {string} columna  columna de snapshots (lista blanca)
 * @returns {object|null}   { capa1, capa2, capa3, mejor } o null si faltan datos
 */
export function analizarVariable(tipo, columna) {
  if (!COLUMNAS_VALIDAS.has(columna)) throw new Error(`Columna no válida: ${columna}`);

  const snaps = DB.query(
    `SELECT fecha, ${columna} AS v FROM snapshots WHERE ${columna} IS NOT NULL ORDER BY fecha`
  );
  if (snaps.length < 2) return null;

  const fechas = rangoFechas(snaps[0].fecha, snaps[snaps.length - 1].fecha);
  const mapEnv = new Map(snaps.map((s) => [s.fecha, s.v]));

  const regs = DB.query(
    "SELECT substr(fecha,1,10) AS f, MAX(intensidad) AS inten " +
    "FROM registros WHERE tipo = ? GROUP BY f", [tipo]
  );
  const mapInt = new Map(regs.map((r) => [r.f, r.inten]));

  const env = fechas.map((f) => mapEnv.has(f) ? mapEnv.get(f) : null);
  const inten = fechas.map((f) => mapInt.has(f) ? mapInt.get(f) : 0);

  const desfase = (k) => env.map((_, i) => i - k >= 0 ? env[i - k] : null);
  const cambio = (k) => env.map((v, i) =>
    i - k >= 0 && v != null && env[i - k] != null ? v - env[i - k] : null);

  const variantes = {
    mismo_dia: env, un_dia: desfase(1), dos_dias: desfase(2),
    cambio_24h: cambio(1), cambio_48h: cambio(2),
  };

  const capa2 = spearman(inten, variantes.mismo_dia);
  const capa3 = VARIANTES.map((v) => ({ variante: v, ...spearman(inten, variantes[v]) }));

  const con = [], sin = [];
  inten.forEach((it, i) => {
    const val = variantes.cambio_24h[i];
    if (val == null) return;
    (it >= 1 ? con : sin).push(val);
  });
  const capa1 = compararGrupos(con, sin);

  const mejor = capa3
    .filter((c) => c.rho != null && confiabilidad(c.n).suficiente)
    .sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho))[0] || null;

  return { capa1, capa2, capa3, mejor };
}
