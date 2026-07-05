/* ============================================================
   state.js — Estado global de la aplicación
   -----------------------------------------------------------
   Un contenedor mínimo de estado compartido con un patrón de
   suscripción. Los módulos pueden leer el estado y reaccionar a
   cambios sin acoplarse entre sí.

   Uso:
     Estado.set("rutaActual", "circadiano");
     const r = Estado.get("rutaActual");
     Estado.suscribir("rutaActual", (valor) => { ... });
   ============================================================ */

const datos = {
  rutaActual: null,   // módulo/sección visible
  config: {},         // copia en memoria de la tabla config
};

const suscriptores = {}; // { clave: [fn, fn, ...] }

function get(clave) {
  return datos[clave];
}

function set(clave, valor) {
  datos[clave] = valor;
  (suscriptores[clave] || []).forEach((fn) => fn(valor));
}

function suscribir(clave, fn) {
  (suscriptores[clave] ||= []).push(fn);
}

export const Estado = { get, set, suscribir };
