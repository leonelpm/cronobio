/* ============================================================
   geo.js — Búsqueda de ciudades (geocodificación)
   -----------------------------------------------------------
   Usa la API de geocodificación de Open-Meteo, gratuita, sin
   llave y con CORS abierto. Convierte el nombre de una ciudad en
   coordenadas, altitud y zona horaria, listos para guardarse en
   la configuración de ubicación.
   ============================================================ */

const URL_BASE = "https://geocoding-api.open-meteo.com/v1/search";

/**
 * Busca ciudades por nombre.
 * @param {string} nombre    texto a buscar
 * @param {string} idioma    'es' | 'en' (para nombres localizados)
 * @returns {Promise<Array>} lista de resultados normalizados
 */
export async function buscarCiudad(nombre, idioma = "es") {
  const q = nombre.trim();
  if (q.length < 2) return [];

  const url = `${URL_BASE}?name=${encodeURIComponent(q)}` +
              `&count=6&language=${idioma}&format=json`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Geocoding HTTP ${res.status}`);
  const data = await res.json();

  return (data.results || []).map((r) => ({
    nombre: r.name,
    // Etiqueta legible: "Guaymas, Estado de Sonora, México"
    etiqueta: [r.name, r.admin1, r.country].filter(Boolean).join(", "),
    lat: r.latitude,
    lon: r.longitude,
    alt: r.elevation ?? 0,
    tz: r.timezone || "UTC",
    pais: r.country || "",
  }));
}
