/* ============================================================
   db.js — Base de datos local
   -----------------------------------------------------------
   Usa sql.js (SQLite compilado a WebAssembly). La base vive en
   memoria como bytes y se respalda en IndexedDB para que
   persista entre sesiones. Además puede exportarse/importarse a
   un archivo, porque es el único lugar donde están los datos.

   API pública (todo asíncrono en la inicialización):
     init()                -> arranca sql.js y carga/crea la base
     guardar()             -> persiste la base en IndexedDB
     exportarArchivo()     -> descarga la base como archivo .sqlite
     importarArchivo(file) -> reemplaza la base con un archivo
     getConfig(clave)      -> lee un valor de configuración
     getConfigTodo()       -> objeto con toda la configuración
     setConfig(clave, val) -> escribe un valor (y persiste)
     query(sql, params)    -> filas como array de objetos
     ejecutar(sql, params) -> ejecuta sin devolver filas
   ============================================================ */

// --- Configuración de IndexedDB ---------------------------------
const IDB_NOMBRE = "cronobio";      // nombre de la base IndexedDB
const IDB_STORE  = "sqlite";        // almacén de objetos
const IDB_CLAVE  = "db-principal";  // clave donde guardamos los bytes

// URL del WASM de sql.js. Se sirve desde CDN; funciona en
// GitHub Pages sin necesidad de backend.
const SQLJS_CDN = "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/";

// --- Valores por defecto para Guaymas, Sonora -------------------
const CONFIG_DEFECTO = {
  ubicacion_nombre: "Guaymas, Sonora",
  latitud:  "27.9186",
  longitud: "-110.8989",
  altitud:  "12",
  zona_horaria: "America/Hermosillo",
};

// Estado interno del módulo
let SQL = null;   // fábrica de sql.js
let db  = null;   // instancia de la base

/* -----------------------------------------------------------------
   Utilidades IndexedDB (promesas ligeras sobre la API por eventos)
   ----------------------------------------------------------------- */

function abrirIndexedDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NOMBRE, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbLeerBytes() {
  return new Promise((resolve, reject) => {
    abrirIndexedDB().then((idb) => {
      const tx = idb.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_CLAVE);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    }).catch(reject);
  });
}

function idbGuardarBytes(bytes) {
  return new Promise((resolve, reject) => {
    abrirIndexedDB().then((idb) => {
      const tx = idb.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(bytes, IDB_CLAVE);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }).catch(reject);
  });
}

/* -----------------------------------------------------------------
   Esquema de la base — se crea solo la primera vez
   ----------------------------------------------------------------- */

function crearEsquema() {
  db.run(`
    CREATE TABLE IF NOT EXISTS config (
      clave TEXT PRIMARY KEY,
      valor TEXT
    );

    CREATE TABLE IF NOT EXISTS registros (
      id INTEGER PRIMARY KEY,
      fecha TEXT,          -- ISO 8601
      tipo TEXT,           -- migraña, dolor articular, ánimo, energía...
      intensidad INTEGER,  -- escala 0 a 10
      notas TEXT
    );

    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY,
      fecha TEXT,
      presion REAL,
      temperatura REAL,
      humedad REAL,
      kp REAL,
      viento_solar REAL,
      densidad_protones REAL,
      amanecer TEXT,
      atardecer TEXT,
      fuente TEXT
    );
  `);

  // Columna añadida en la Fase 3 (resonancia Schumann, registro manual).
  // ALTER idempotente: si ya existe, sql.js lanza y lo ignoramos.
  try { db.run("ALTER TABLE snapshots ADD COLUMN schumann REAL"); } catch { /* ya existe */ }

  // Inserta la configuración por defecto solo si no existe ya.
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO config (clave, valor) VALUES (?, ?)"
  );
  for (const [clave, valor] of Object.entries(CONFIG_DEFECTO)) {
    stmt.run([clave, valor]);
  }
  stmt.free();
}

/* -----------------------------------------------------------------
   Inicialización
   ----------------------------------------------------------------- */

async function init() {
  // window.initSqlJs lo provee el <script> de sql-wasm.js en index.html
  SQL = await window.initSqlJs({
    locateFile: (archivo) => SQLJS_CDN + archivo,
  });

  const bytes = await idbLeerBytes();
  if (bytes) {
    // Base existente: la cargamos tal cual.
    db = new SQL.Database(bytes);
    // Por si el archivo es de una versión anterior, aseguramos esquema.
    crearEsquema();
  } else {
    // Primera vez: base nueva con esquema y valores por defecto.
    db = new SQL.Database();
    crearEsquema();
    await guardar();
  }
}

/* -----------------------------------------------------------------
   Persistencia
   ----------------------------------------------------------------- */

async function guardar() {
  const bytes = db.export(); // Uint8Array con toda la base
  await idbGuardarBytes(bytes);
}

/* -----------------------------------------------------------------
   Exportar / importar a archivo (respaldo del usuario)
   ----------------------------------------------------------------- */

function exportarArchivo() {
  const bytes = db.export();
  const blob = new Blob([bytes], { type: "application/x-sqlite3" });
  const url = URL.createObjectURL(blob);

  const fecha = new Date().toISOString().slice(0, 10);
  const a = document.createElement("a");
  a.href = url;
  a.download = `cronobio-${fecha}.sqlite`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function importarArchivo(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Validamos abriendo la base antes de reemplazar la actual.
  const nueva = new SQL.Database(bytes);
  // Comprobación mínima de que es una base de esta app.
  nueva.exec("SELECT clave FROM config LIMIT 1");

  if (db) db.close();
  db = nueva;
  crearEsquema(); // por si el respaldo trae un esquema más viejo
  await guardar();
}

/* -----------------------------------------------------------------
   Configuración
   ----------------------------------------------------------------- */

function getConfig(clave) {
  const res = db.exec("SELECT valor FROM config WHERE clave = ?", [clave]);
  if (res.length && res[0].values.length) return res[0].values[0][0];
  return null;
}

function getConfigTodo() {
  const salida = {};
  const res = db.exec("SELECT clave, valor FROM config");
  if (res.length) {
    for (const [clave, valor] of res[0].values) salida[clave] = valor;
  }
  return salida;
}

async function setConfig(clave, valor) {
  db.run(
    "INSERT INTO config (clave, valor) VALUES (?, ?) " +
    "ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor",
    [clave, String(valor)]
  );
  await guardar();
}

function restablecerConfig() {
  return Promise.all(
    Object.entries(CONFIG_DEFECTO).map(([k, v]) => setConfig(k, v))
  );
}

/* -----------------------------------------------------------------
   Consultas genéricas (útiles para los módulos futuros)
   ----------------------------------------------------------------- */

function query(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const filas = [];
  while (stmt.step()) filas.push(stmt.getAsObject());
  stmt.free();
  return filas;
}

async function ejecutar(sql, params = []) {
  db.run(sql, params);
  await guardar();
}

// Ejecuta sin persistir. Útil para escribir muchas filas en lote y
// llamar guardar() una sola vez al final (mucho más rápido).
function run(sql, params = []) {
  db.run(sql, params);
}

// --- Exportación del módulo -------------------------------------
export const DB = {
  init,
  guardar,
  exportarArchivo,
  importarArchivo,
  getConfig,
  getConfigTodo,
  setConfig,
  restablecerConfig,
  query,
  ejecutar,
  run,
  CONFIG_DEFECTO,
};
