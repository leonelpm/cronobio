/* ============================================================
   app.js — Punto de entrada de la aplicación
   -----------------------------------------------------------
   Arranca el núcleo (base de datos + idioma), construye el
   armazón de la interfaz (cabecera, barra lateral, área de
   contenido), registra las vistas en el router y conecta la
   navegación. Es el único archivo que "conoce" a todos los
   demás; los módulos futuros solo se registran aquí.
   ============================================================ */

import { DB }     from "./core/db.js";
import { I18N }   from "./core/i18n.js";
import { Router } from "./core/router.js";
import { Estado } from "./core/state.js";
import { Config } from "./core/config.js";
import { el, encabezadoVista, placeholderModulo, toast, campo }
  from "./ui/components.js";
import { buscarCiudad } from "./lib/geo.js";

// --- Módulos construidos (los demás siguen como placeholder) ---
import { Circadiano } from "./modules/circadian/circadian.js";
import { Biometeo }   from "./modules/biometeo/biometeo.js";
import { Espacial }   from "./modules/space/space.js";
import { Chrono }     from "./modules/chrono/chrono.js";

/* -----------------------------------------------------------------
   Definición de las secciones de navegación
   ----------------------------------------------------------------- */

// Los cuatro módulos del plan. Por ahora muestran un placeholder;
// en fases posteriores cada uno importará su propio módulo aislado
// desde js/modules/<carpeta>/ y expondrá montar()/desmontar().
const MODULOS = [
  { ruta: "circadiano", icono: "☀️", i18n: "nav.circadiano",
    titulo: "circadiano.titulo", desc: "circadiano.desc" },
  { ruta: "biometeo",   icono: "🌡️", i18n: "nav.biometeo",
    titulo: "biometeo.titulo",   desc: "biometeo.desc" },
  { ruta: "espacial",   icono: "🛰️", i18n: "nav.espacial",
    titulo: "espacial.titulo",   desc: "espacial.desc" },
  { ruta: "crono",      icono: "🧭", i18n: "nav.crono",
    titulo: "crono.titulo",      desc: "crono.desc" },
];

/* -----------------------------------------------------------------
   Vista placeholder genérica para un módulo aún no construido
   ----------------------------------------------------------------- */

function vistaPlaceholder(mod) {
  return {
    montar(contenedor) {
      const raiz = el("div", { class: "contenido" }, [
        encabezadoVista(mod.titulo, mod.desc),
        placeholderModulo(mod.icono),
      ]);
      contenedor.appendChild(raiz);
      I18N.aplicar(raiz); // traduce los nodos recién creados
    },
    // desmontar() no hace falta aquí; el router limpia el contenedor.
  };
}

/* -----------------------------------------------------------------
   Vista de Ajustes (ubicación + respaldo de datos)
   ----------------------------------------------------------------- */

function vistaAjustes() {
  return {
    montar(contenedor) {
      const cfg = DB.getConfigTodo();

      // --- Campos de ubicación ---
      const fNombre = campo("ajustes.nombre",
        { id: "cfg-nombre", value: cfg.ubicacion_nombre ?? "" });
      const fLat = campo("ajustes.latitud",
        { id: "cfg-lat", type: "number", step: "0.0001", value: cfg.latitud ?? "" });
      const fLon = campo("ajustes.longitud",
        { id: "cfg-lon", type: "number", step: "0.0001", value: cfg.longitud ?? "" });
      const fAlt = campo("ajustes.altitud",
        { id: "cfg-alt", type: "number", step: "1", value: cfg.altitud ?? "" });
      const fTz = campo("ajustes.zona_horaria",
        { id: "cfg-tz", value: cfg.zona_horaria ?? "" });

      // --- Buscador de ciudad (geocodificación) ---
      // Al elegir un resultado, rellena todos los campos de golpe.
      const inputBuscar = el("input", {
        type: "text", id: "cfg-buscar",
        "data-i18n-placeholder": "ajustes.buscar_ph",
      });
      const resultados = el("div", { class: "geo-resultados" });

      const rellenar = (ciudad) => {
        fNombre.input.value = ciudad.etiqueta;
        fLat.input.value = ciudad.lat;
        fLon.input.value = ciudad.lon;
        fAlt.input.value = ciudad.alt;
        fTz.input.value = ciudad.tz;
        resultados.innerHTML = "";
        inputBuscar.value = "";
        toast(I18N.t("ajustes.ciudad_elegida"));
      };

      let debounce = null;
      inputBuscar.addEventListener("input", () => {
        clearTimeout(debounce);
        const q = inputBuscar.value.trim();
        if (q.length < 2) { resultados.innerHTML = ""; return; }
        debounce = setTimeout(async () => {
          resultados.innerHTML =
            `<div class="geo-cargando" data-i18n="ajustes.buscando"></div>`;
          I18N.aplicar(resultados);
          try {
            const lista = await buscarCiudad(q, I18N.getIdioma());
            resultados.innerHTML = "";
            if (!lista.length) {
              resultados.appendChild(
                el("div", { class: "geo-vacio", "data-i18n": "ajustes.sin_resultados" }));
              I18N.aplicar(resultados);
              return;
            }
            for (const ciudad of lista) {
              resultados.appendChild(el("button", {
                class: "geo-item", type: "button", onClick: () => rellenar(ciudad),
              }, [
                el("span", { class: "geo-item-nombre", text: ciudad.etiqueta }),
                el("span", { class: "geo-item-coord",
                  text: `${ciudad.lat.toFixed(2)}, ${ciudad.lon.toFixed(2)} · ${ciudad.alt}m` }),
              ]));
            }
          } catch (err) {
            console.error(err);
            resultados.innerHTML = "";
            resultados.appendChild(
              el("div", { class: "geo-vacio", "data-i18n": "ajustes.busqueda_error" }));
            I18N.aplicar(resultados);
          }
        }, 350);
      });

      const buscador = el("div", { class: "geo-buscador" }, [
        el("label", { "data-i18n": "ajustes.buscar_ciudad" }),
        inputBuscar,
        resultados,
      ]);

      const btnGuardar = el("button",
        { class: "btn btn-primary", "data-i18n": "accion.guardar" });
      const btnReset = el("button",
        { class: "btn", "data-i18n": "accion.restablecer" });

      btnGuardar.addEventListener("click", async () => {
        await DB.setConfig("ubicacion_nombre", fNombre.input.value.trim());
        await DB.setConfig("latitud",  fLat.input.value.trim());
        await DB.setConfig("longitud", fLon.input.value.trim());
        await DB.setConfig("altitud",  fAlt.input.value.trim());
        await DB.setConfig("zona_horaria", fTz.input.value.trim());
        Estado.set("config", DB.getConfigTodo());
        toast(I18N.t("ajustes.guardado"));
      });

      btnReset.addEventListener("click", async () => {
        await DB.restablecerConfig();
        Estado.set("config", DB.getConfigTodo());
        Router.ir("ajustes"); // recarga la vista con los valores por defecto
      });

      const panelUbicacion = el("div", { class: "panel" }, [
        el("h2", { "data-i18n": "ajustes.ubicacion" }),
        buscador,
        el("div", { class: "geo-separador" }, [
          el("span", { "data-i18n": "ajustes.o_manual" }),
        ]),
        fNombre.campo,
        el("div", { class: "grid-2" }, [fLat.campo, fLon.campo]),
        el("div", { class: "grid-2" }, [fAlt.campo, fTz.campo]),
        el("div", { class: "acciones-fila" }, [btnGuardar, btnReset]),
      ]);

      // --- Sección de datos y respaldo ---
      const panelDatos = el("div", { class: "panel", style: "margin-top:24px" }, [
        el("h2", { "data-i18n": "ajustes.datos" }),
        el("p", { "data-i18n": "ajustes.datos_desc" }),
        el("div", { class: "acciones-fila" }, [
          el("button", {
            class: "btn", "data-i18n": "accion.exportar",
            onClick: exportarBase,
          }),
          el("button", {
            class: "btn", "data-i18n": "accion.importar",
            onClick: importarBase,
          }),
        ]),
      ]);

      const raiz = el("div", { class: "contenido" }, [
        encabezadoVista("ajustes.titulo", "ajustes.desc"),
        panelUbicacion,
        panelDatos,
      ]);
      contenedor.appendChild(raiz);
      I18N.aplicar(raiz);
    },
  };
}

/* -----------------------------------------------------------------
   Exportar / importar base (usado por cabecera y por Ajustes)
   ----------------------------------------------------------------- */

function exportarBase() {
  DB.exportarArchivo();
  toast(I18N.t("ajustes.exportado"));
}

function importarBase() {
  // Input de archivo temporal disparado por el botón.
  const input = el("input", { type: "file", accept: ".sqlite,.db,application/x-sqlite3" });
  input.style.display = "none";
  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    if (!confirm(I18N.t("ajustes.confirmar_import"))) return;
    try {
      await DB.importarArchivo(file);
      Estado.set("config", DB.getConfigTodo());
      toast(I18N.t("ajustes.importado"));
      Router.ir(Router.rutaActual()); // refresca la vista con los datos nuevos
    } catch (err) {
      console.error(err);
      toast(I18N.t("ajustes.import_error"), "error");
    }
  });
  document.body.appendChild(input);
  input.click();
  input.remove();
}

/* -----------------------------------------------------------------
   Construcción del armazón de interfaz
   ----------------------------------------------------------------- */

function construirShell() {
  const app = document.getElementById("app");

  // --- Cabecera ---
  const langToggle = el("div", { class: "lang-toggle" }, [
    botonIdioma("es", "ES"),
    botonIdioma("en", "EN"),
  ]);

  const header = el("header", { class: "header" }, [
    el("div", { class: "marca" }, [
      el("div", { class: "logo", text: "◐" }),
      el("div", {}, [
        el("div", { "data-i18n": "app.titulo" }),
      ]),
    ]),
    el("div", { class: "acciones" }, [
      el("button", {
        class: "btn btn-icon", "data-i18n-title": "accion.exportar",
        text: "⭳", onClick: exportarBase,
      }),
      el("button", {
        class: "btn btn-icon", "data-i18n-title": "accion.importar",
        text: "⭱", onClick: importarBase,
      }),
      langToggle,
    ]),
  ]);

  // --- Barra lateral ---
  const nav = el("nav", { class: "sidebar" });
  const itemsNav = {}; // ruta -> botón, para marcar el activo

  // Ajustes va primero, arriba de los módulos.
  const itemAjustes = el("button", { class: "nav-item", onClick: () => Router.ir("ajustes") }, [
    el("span", { class: "nav-icono", text: "⚙" }),
    el("span", { "data-i18n": "nav.ajustes" }),
  ]);
  itemsNav["ajustes"] = itemAjustes;
  nav.appendChild(itemAjustes);

  nav.appendChild(el("div", { class: "separador" }));
  nav.appendChild(el("div", { class: "nav-titulo", "data-i18n": "nav.seccion" }));

  for (const mod of MODULOS) {
    const item = el("button", { class: "nav-item", onClick: () => Router.ir(mod.ruta) }, [
      el("span", { class: "nav-icono", text: mod.icono }),
      el("span", { "data-i18n": mod.i18n }),
    ]);
    itemsNav[mod.ruta] = item;
    nav.appendChild(item);
  }

  // --- Área principal ---
  const main = el("main", { class: "main" });
  const contenido = el("div", { id: "vista" });
  main.appendChild(contenido);

  app.appendChild(header);
  app.appendChild(nav);
  app.appendChild(main);

  // Marca el elemento de navegación activo según la ruta.
  Estado.suscribir("rutaActual", (ruta) => {
    Object.entries(itemsNav).forEach(([r, item]) => {
      item.classList.toggle("activo", r === ruta);
    });
  });

  return contenido; // contenedor donde el router monta las vistas
}

function botonIdioma(lang, etiqueta) {
  const btn = el("button", { text: etiqueta, onClick: () => I18N.setIdioma(lang) });
  const marcar = (actual) => btn.classList.toggle("activo", actual === lang);
  marcar(I18N.getIdioma());
  I18N.onCambio(marcar);
  return btn;
}

/* -----------------------------------------------------------------
   Arranque
   ----------------------------------------------------------------- */

async function main() {
  try {
    await DB.init();   // sql.js + IndexedDB
    await I18N.init(); // diccionarios + idioma guardado
  } catch (err) {
    console.error(err);
    document.getElementById("app").innerHTML =
      `<div style="padding:40px;color:#e06c75">
         Error al iniciar la aplicación: ${err.message}
       </div>`;
    return;
  }

  Estado.set("config", DB.getConfigTodo());

  const contenedor = construirShell();
  // El shell se crea después de I18N.init(), así que hay que traducir
  // ahora sus textos (cabecera y barra lateral); si no, salen vacíos.
  I18N.aplicar(document);

  // Registro de vistas en el router.
  // Ajustes se registra primero para que sea la ruta por defecto:
  // lo primero que ve el usuario es la selección de ciudad.
  Router.registrar("ajustes", vistaAjustes());
  for (const mod of MODULOS) {
    Router.registrar(mod.ruta, vistaPlaceholder(mod));
  }
  // Módulos construidos sustituyen a su placeholder.
  Router.registrar("circadiano", Circadiano); // Fase 1
  Router.registrar("biometeo", Biometeo);      // Fase 2
  Router.registrar("espacial", Espacial);      // Fase 3
  Router.registrar("crono", Chrono);           // Fase 4

  Router.iniciar(contenedor);
}

main();
