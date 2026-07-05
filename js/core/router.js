/* ============================================================
   router.js — Navegación entre módulos
   -----------------------------------------------------------
   Enrutador por hash (#ruta). Cada "vista" respeta el contrato
   de los módulos: un objeto con
       montar(contenedor)   -> pinta la vista dentro del elemento
       desmontar()          -> limpia (opcional)
   El router se encarga de desmontar la vista anterior antes de
   montar la siguiente, para que los módulos queden aislados.

   API:
     registrar(ruta, vista)  -> añade una vista al router
     iniciar(contenedor)     -> arranca y pinta la ruta del hash
     ir(ruta)                -> navega a una ruta
     rutaActual()            -> ruta visible
   ============================================================ */

import { Estado } from "./state.js";

const vistas = {};        // { ruta: { montar, desmontar } }
let contenedor = null;    // elemento donde se monta la vista
let vistaActiva = null;   // vista actualmente montada
let rutaPorDefecto = null;

function registrar(ruta, vista) {
  vistas[ruta] = vista;
  if (!rutaPorDefecto) rutaPorDefecto = ruta;
}

function resolverRuta() {
  const hash = location.hash.replace(/^#\/?/, "");
  return vistas[hash] ? hash : rutaPorDefecto;
}

async function montarRuta(ruta) {
  // Desmonta la vista anterior para conservar el aislamiento.
  if (vistaActiva && typeof vistaActiva.desmontar === "function") {
    vistaActiva.desmontar();
  }
  contenedor.innerHTML = "";

  const vista = vistas[ruta];
  vistaActiva = vista;
  Estado.set("rutaActual", ruta);
  await vista.montar(contenedor);

  // El área de contenido vuelve arriba al cambiar de vista.
  contenedor.parentElement.scrollTop = 0;
}

function iniciar(el) {
  contenedor = el;
  window.addEventListener("hashchange", () => montarRuta(resolverRuta()));
  const ruta = resolverRuta();
  if (!location.hash) location.hash = `#/${ruta}`;
  montarRuta(ruta);
}

function ir(ruta) {
  if (location.hash === `#/${ruta}`) {
    montarRuta(ruta); // ya estamos ahí: forzamos re-montaje
  } else {
    location.hash = `#/${ruta}`;
  }
}

function rutaActual() {
  return Estado.get("rutaActual");
}

export const Router = { registrar, iniciar, ir, rutaActual };
