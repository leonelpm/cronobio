/* ============================================================
   config.js — Lectura y escritura de la ubicación y ajustes
   -----------------------------------------------------------
   Capa fina sobre DB para trabajar con la ubicación como un
   objeto tipado, en vez de leer clave por clave. Todos los
   módulos que necesiten las coordenadas deberían pasar por aquí.

   API:
     getUbicacion()      -> { nombre, lat, lon, alt, tz }
     setUbicacion(obj)   -> guarda esos cinco valores
     get(clave)          -> valor suelto de config
     set(clave, valor)   -> escribe un valor suelto
   ============================================================ */

import { DB } from "./db.js";

function getUbicacion() {
  const c = DB.getConfigTodo();
  return {
    nombre: c.ubicacion_nombre ?? "",
    lat: parseFloat(c.latitud),
    lon: parseFloat(c.longitud),
    alt: parseFloat(c.altitud) || 0,
    tz: c.zona_horaria || "UTC",
  };
}

async function setUbicacion({ nombre, lat, lon, alt, tz }) {
  await DB.setConfig("ubicacion_nombre", nombre ?? "");
  await DB.setConfig("latitud",  String(lat));
  await DB.setConfig("longitud", String(lon));
  await DB.setConfig("altitud",  String(alt ?? 0));
  await DB.setConfig("zona_horaria", tz ?? "UTC");
}

export const Config = {
  getUbicacion,
  setUbicacion,
  get: (clave) => DB.getConfig(clave),
  set: (clave, valor) => DB.setConfig(clave, valor),
};
