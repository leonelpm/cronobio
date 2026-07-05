/* ============================================================
   weather.js — Datos de clima (Open-Meteo)
   -----------------------------------------------------------
   Trae presión a nivel del mar, temperatura y humedad desde
   Open-Meteo: API gratuita, sin llave y con CORS abierto, ideal
   para un sitio estático. Devuelve un snapshot diario ya
   agregado (promedio del día) listo para guardar en la base.

   La presión (pressure_msl, en hPa) es la variable de mayor
   interés para migraña y dolor articular, por lo que se conserva
   con cuidado y es la base del análisis de cambios bruscos.
   ============================================================ */

const URL_FORECAST = "https://api.open-meteo.com/v1/forecast";

// Promedio de un arreglo ignorando valores nulos.
function promedio(valores) {
  const v = valores.filter((x) => x != null && !Number.isNaN(x));
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

// Redondea a un número de decimales (o null si no hay dato).
function red(x, dec = 1) {
  if (x == null) return null;
  return Math.round(x * 10 ** dec) / 10 ** dec;
}

/**
 * Descarga los últimos `dias` días (incluido hoy) y los agrega a
 * un snapshot diario por fecha local.
 * @param {number} lat
 * @param {number} lon
 * @param {string} tz    zona horaria IANA
 * @param {number} dias  1..92 (límite de past_days de Open-Meteo)
 * @returns {Promise<Array>} [{ fecha, presion, temperatura, humedad, fuente }]
 */
export async function sincronizarRecientes(lat, lon, tz, dias = 30) {
  const pastDays = Math.min(92, Math.max(1, Math.round(dias)));

  const url = `${URL_FORECAST}?latitude=${lat}&longitude=${lon}` +
    `&hourly=pressure_msl,temperature_2m,relative_humidity_2m` +
    `&past_days=${pastDays}&forecast_days=1` +
    `&timezone=${encodeURIComponent(tz)}`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  const data = await res.json();

  const h = data.hourly;
  if (!h || !h.time) return [];

  // Agrupa las horas por fecha local (los primeros 10 caracteres ISO).
  const porDia = new Map();
  for (let i = 0; i < h.time.length; i++) {
    const fecha = h.time[i].slice(0, 10);
    if (!porDia.has(fecha)) {
      porDia.set(fecha, { presion: [], temperatura: [], humedad: [] });
    }
    const d = porDia.get(fecha);
    d.presion.push(h.pressure_msl[i]);
    d.temperatura.push(h.temperature_2m[i]);
    d.humedad.push(h.relative_humidity_2m[i]);
  }

  const salida = [];
  for (const [fecha, d] of porDia) {
    salida.push({
      fecha,
      presion: red(promedio(d.presion), 1),
      temperatura: red(promedio(d.temperatura), 1),
      humedad: red(promedio(d.humedad), 0),
      fuente: "open-meteo",
    });
  }
  // Orden cronológico ascendente.
  salida.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return salida;
}
