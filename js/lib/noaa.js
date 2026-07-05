/* ============================================================
   noaa.js — Datos de clima espacial (NOAA SWPC)
   -----------------------------------------------------------
   Consume los datos abiertos de NOAA Space Weather Prediction
   Center, que no requieren llave y permiten acceso directo desde
   el navegador (CORS abierto):

     · Índice Kp planetario          (cadencia 3 h, ~8 días)
     · Viento solar: velocidad y
       densidad de protones (DSCOVR)  (cadencia 1 min, ~24 h)
     · Fulguraciones de rayos X (GOES) (lista de 7 días)

   Todas las horas de NOAA están en UTC. La agregación diaria
   agrupa por fecha UTC, suficiente para fenómenos globales.
   ============================================================ */

const BASE = "https://services.swpc.noaa.gov";

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`NOAA HTTP ${res.status}`);
  return res.json();
}

const num = (v) =>
  v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
const round = (x, d = 2) => x == null ? null : Math.round(x * 10 ** d) / 10 ** d;
const media = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

/* -----------------------------------------------------------------
   Descargas
   ----------------------------------------------------------------- */

// Índice Kp. Tolera tanto formato de objetos como de matriz+cabecera.
export async function fetchKp() {
  const d = await getJson(`${BASE}/products/noaa-planetary-k-index.json`);
  if (!d.length) return [];
  if (Array.isArray(d[0])) {
    const [head, ...filas] = d;
    const iT = head.indexOf("time_tag");
    const iK = head.findIndex((h) => /kp/i.test(h));
    return filas.map((r) => ({ time: r[iT], kp: num(r[iK]) }));
  }
  return d.map((o) => ({ time: o.time_tag, kp: num(o.Kp ?? o.kp) }));
}

// Viento solar (velocidad y densidad de protones), ~24 h, orden ascendente.
export async function fetchVientoSolar() {
  const d = await getJson(`${BASE}/json/rtsw/rtsw_wind_1m.json`);
  return d
    .map((o) => ({ time: o.time_tag, speed: num(o.proton_speed), density: num(o.proton_density) }))
    .filter((r) => r.time)
    .sort((a, b) => a.time.localeCompare(b.time));
}

// Fulguraciones de rayos X de los últimos 7 días, más recientes primero.
export async function fetchFulguraciones() {
  const d = await getJson(`${BASE}/json/goes/primary/xray-flares-7-day.json`);
  return d
    .map((o) => ({ pico: o.max_time, inicio: o.begin_time, clase: o.max_class || o.begin_class }))
    .filter((f) => f.clase)
    .sort((a, b) => (b.pico || "").localeCompare(a.pico || ""));
}

/* -----------------------------------------------------------------
   Agregación a snapshot diario (por fecha UTC)
   ----------------------------------------------------------------- */

// Kp diario: el máximo del día (la actividad geomagnética se mide por su pico).
export function kpDiarioMax(serie) {
  const m = new Map();
  for (const { time, kp } of serie) {
    if (kp == null) continue;
    const f = time.slice(0, 10);
    m.set(f, Math.max(m.get(f) ?? -Infinity, kp));
  }
  return [...m].map(([fecha, kp]) => ({ fecha, kp: round(kp, 2) }));
}

// Viento solar diario: media de velocidad y densidad.
export function vientoDiarioMedia(serie) {
  const m = new Map();
  for (const { time, speed, density } of serie) {
    const f = time.slice(0, 10);
    if (!m.has(f)) m.set(f, { s: [], d: [] });
    if (speed != null) m.get(f).s.push(speed);
    if (density != null) m.get(f).d.push(density);
  }
  return [...m].map(([fecha, { s, d }]) => ({
    fecha,
    viento_solar: round(media(s), 0),
    densidad_protones: round(media(d), 2),
  }));
}

// Nivel de tormenta geomagnética a partir de Kp (escala G de NOAA).
export function nivelTormenta(kp) {
  if (kp == null) return null;
  if (kp >= 9) return "G5";
  if (kp >= 8) return "G4";
  if (kp >= 7) return "G3";
  if (kp >= 6) return "G2";
  if (kp >= 5) return "G1";
  return null; // por debajo de 5 no hay tormenta
}
