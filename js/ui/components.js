/* ============================================================
   components.js — Piezas de interfaz reutilizables
   -----------------------------------------------------------
   Pequeños ayudantes para crear DOM sin frameworks. Cualquier
   módulo puede importar estas funciones en lugar de repetir
   `document.createElement` por todos lados.
   ============================================================ */

/**
 * Crea un elemento con atributos e hijos.
 * @param {string} tag              nombre de etiqueta ('div', 'button'...)
 * @param {object} props            atributos: class, id, onClick, dataset, html...
 * @param {Array}  hijos            nodos o cadenas de texto
 */
export function el(tag, props = {}, hijos = []) {
  const nodo = document.createElement(tag);

  for (const [clave, valor] of Object.entries(props)) {
    if (clave === "class") nodo.className = valor;
    else if (clave === "html") nodo.innerHTML = valor;
    else if (clave === "text") nodo.textContent = valor;
    else if (clave === "dataset") Object.assign(nodo.dataset, valor);
    else if (clave.startsWith("on") && typeof valor === "function") {
      nodo.addEventListener(clave.slice(2).toLowerCase(), valor);
    } else if (valor !== null && valor !== undefined && valor !== false) {
      nodo.setAttribute(clave, valor);
    }
  }

  for (const hijo of [].concat(hijos)) {
    if (hijo == null) continue;
    nodo.appendChild(
      typeof hijo === "string" ? document.createTextNode(hijo) : hijo
    );
  }
  return nodo;
}

/** Encabezado de vista con título y descripción (con claves i18n). */
export function encabezadoVista(claveTitulo, claveDesc) {
  return el("div", { class: "vista-header" }, [
    el("h1", { "data-i18n": claveTitulo }),
    el("p", { "data-i18n": claveDesc }),
  ]);
}

/** Placeholder para los módulos aún no construidos. */
export function placeholderModulo(icono) {
  return el("div", { class: "placeholder" }, [
    el("div", { class: "icono-grande", text: icono }),
    el("h3", { "data-i18n": "placeholder.proximamente" }),
    el("p", { "data-i18n": "placeholder.mensaje" }),
  ]);
}

/** Aviso flotante temporal (toast). tipo: 'ok' | 'error'. */
let toastTimer = null;
export function toast(mensaje, tipo = "ok") {
  let t = document.querySelector(".toast");
  if (!t) {
    t = el("div", { class: "toast" });
    document.body.appendChild(t);
  }
  t.textContent = mensaje;
  t.classList.toggle("error", tipo === "error");
  // Reinicia la animación
  requestAnimationFrame(() => t.classList.add("visible"));

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("visible"), 2600);
}

/** Campo de formulario etiquetado. Devuelve { campo, input }. */
export function campo(claveLabel, { id, type = "text", value = "", step } = {}) {
  const input = el("input", { id, type, value, step: step ?? null });
  const contenedor = el("div", { class: "campo" }, [
    el("label", { for: id, "data-i18n": claveLabel }),
    input,
  ]);
  return { campo: contenedor, input };
}
