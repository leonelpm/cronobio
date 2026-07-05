/* ============================================================
   i18n.js — Internacionalización (español / inglés)
   -----------------------------------------------------------
   Carga los dos diccionarios JSON y reemplaza los textos de la
   interfaz al vuelo, sin recargar la página. El idioma elegido
   se guarda en localStorage y se recuerda entre sesiones.

   Cómo marcar textos traducibles en el HTML:
     <span data-i18n="nav.circadiano"></span>       -> textContent
     <input data-i18n-placeholder="ajustes.nombre"> -> placeholder
     <button data-i18n-title="accion.guardar">      -> title

   API:
     init()          -> carga diccionarios y aplica el idioma guardado
     t(clave)        -> devuelve la traducción de una clave
     setIdioma(lang) -> cambia idioma, persiste y reaplica
     getIdioma()     -> idioma actual ('es' | 'en')
     aplicar(raiz)   -> reaplica traducciones a un subárbol del DOM
     onCambio(fn)    -> suscribe una función al cambio de idioma
   ============================================================ */

const CLAVE_LS = "cronobio-idioma"; // clave en localStorage
const IDIOMA_DEFECTO = "es";

const diccionarios = {}; // { es: {...}, en: {...} }
let idiomaActual = IDIOMA_DEFECTO;
const suscriptores = []; // funciones a llamar cuando cambia el idioma

async function cargarDiccionario(lang) {
  const res = await fetch(`data/i18n_${lang}.json`);
  if (!res.ok) throw new Error(`No se pudo cargar el idioma ${lang}`);
  diccionarios[lang] = await res.json();
}

async function init() {
  await Promise.all([
    cargarDiccionario("es"),
    cargarDiccionario("en"),
  ]);

  const guardado = localStorage.getItem(CLAVE_LS);
  idiomaActual = diccionarios[guardado] ? guardado : IDIOMA_DEFECTO;

  document.documentElement.lang = idiomaActual;
  aplicar(document);
}

// Devuelve la traducción; si falta, cae al español y luego a la clave.
function t(clave) {
  const dic = diccionarios[idiomaActual] || {};
  if (clave in dic) return dic[clave];
  const fallback = diccionarios[IDIOMA_DEFECTO] || {};
  return fallback[clave] ?? clave;
}

// Reemplaza los textos de todos los elementos marcados dentro de `raiz`.
function aplicar(raiz = document) {
  raiz.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.getAttribute("data-i18n"));
  });
  raiz.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.getAttribute("data-i18n-placeholder"));
  });
  raiz.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.title = t(el.getAttribute("data-i18n-title"));
  });
}

function setIdioma(lang) {
  if (!diccionarios[lang] || lang === idiomaActual) {
    // Aun si es el mismo, notificamos para refrescar el estado activo.
    if (lang === idiomaActual) suscriptores.forEach((fn) => fn(idiomaActual));
    return;
  }
  idiomaActual = lang;
  localStorage.setItem(CLAVE_LS, lang);
  document.documentElement.lang = lang;
  aplicar(document);
  suscriptores.forEach((fn) => fn(lang));
}

function getIdioma() {
  return idiomaActual;
}

function onCambio(fn) {
  suscriptores.push(fn);
}

export const I18N = { init, t, aplicar, setIdioma, getIdioma, onCambio };
