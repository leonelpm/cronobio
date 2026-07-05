# Cronobiología y Biometeorología Personal

Aplicación web personal que liga tu fisiología y tus estados a las condiciones reales de tu entorno: la luz solar del día, el clima y el clima espacial. Mide variables ambientales objetivas, te deja registrar tus síntomas y estados, y busca correlaciones entre ambos **como registro personal, no como afirmación universal**.

Toda la lógica corre en el navegador. No hay servidor propio ni base de datos remota: el despliegue es trivial, no hay costos, y el código vive en un solo lugar que puedes seguir de principio a fin.

---

## Características

- **Circadiano** — amanecer, atardecer, mediodía solar, duración del día, crepúsculos civil/náutico/astronómico y ventanas de luz matutina y de reducción de luz azul nocturna, sobre una línea de tiempo del día.
- **Biometeorología** — presión, temperatura y humedad (con énfasis en los cambios bruscos de presión) más un **motor de correlación de 3 capas** entre tus síntomas y el clima.
- **Clima espacial** — índice Kp, viento solar y fulguraciones de NOAA SWPC, con resonancia Schumann como registro manual.
- **Cronobiología aplicada** — deriva de tus propios registros con hora tus mejores ventanas para trabajo profundo, ejercicio, meditación y comidas, sobre el ciclo de luz local.
- **Ubicación configurable** con buscador de ciudades (Guaymas por defecto).
- **Bilingüe** español / inglés, con cambio al vuelo.
- **Tema** Atom One Dark.
- **Respaldo** completo de la base a archivo (exportar / importar).

---

## Stack y decisiones técnicas

- **HTML, CSS y JavaScript vanilla**, sin frameworks ni paso de compilación.
- **sql.js** (SQLite compilado a WebAssembly) para los datos personales, respaldado en **IndexedDB** para que persistan entre sesiones.
- **Módulos ES nativos**. Cada módulo vive aislado en su carpeta, expone una función de montaje y una de desmontaje, y no toca los archivos de otro módulo. El núcleo compartido (base de datos, idioma, estadística, gráficas) se escribe una vez y todos lo reutilizan.
- **Hospedaje**: GitHub Pages (sitio estático puro).

### Datos externos (sin llave, CORS abierto)

| Fuente | Uso |
|---|---|
| [Astronomy Engine](https://github.com/cosinekitty/astronomy) (CDN) | Efemérides solares |
| [Open-Meteo](https://open-meteo.com/) | Clima y geocodificación de ciudades |
| [NOAA SWPC](https://services.swpc.noaa.gov/) | Índice Kp, viento solar y fulguraciones |

---

## Cómo ejecutar

La app usa módulos ES y WebAssembly, así que **debe servirse por HTTP** (no funciona abriendo `index.html` con doble clic). Desde la carpeta del proyecto:

```bash
python3 -m http.server 8000
```

Abre **http://localhost:8000**. La primera carga descarga sql.js y (al entrar a Circadiano) Astronomy Engine desde CDN, por lo que necesita conexión la primera vez.

### Recorrido sugerido

1. **Ajustes** (pantalla inicial): busca tu ciudad y guarda. Ajusta la altitud a tu punto exacto: es lo que más afina la precisión de las efemérides.
2. **Circadiano**: revisa tu día solar y tus ventanas de luz.
3. **Biometeorología**: *Sincronizar clima* → *Datos de ejemplo* para ver el motor de correlación al instante.
4. **Clima espacial**: *Sincronizar clima espacial* para ver Kp, viento solar y fulguraciones.
5. **Cronobiología**: registra estados con hora (energía, claridad, calma, hambre); con varios registros aparecen tus ventanas del día.

---

## Estructura del proyecto

```
index.html
css/
  theme.css            variables Atom One Dark y estilos base
  layout.css           armazón (cabecera, barra lateral, contenido)
js/
  app.js               orquestador: shell, navegación, registro de módulos
  core/
    db.js              sql.js + IndexedDB, export/import, esquema
    i18n.js            diccionarios y toggle de idioma
    state.js           estado global con suscripción
    router.js          navegación entre módulos (montar/desmontar)
    config.js          lectura y escritura de la ubicación
  lib/
    astronomy.js       wrapper de Astronomy Engine
    weather.js         clima (Open-Meteo)
    geo.js             buscador de ciudades (geocodificación)
    noaa.js            clima espacial (NOAA SWPC)
    stats.js           Spearman, comparación de grupos, cuidado estadístico
    analysis.js        motor de correlación reutilizable
  modules/
    circadian/         Fase 1
    biometeo/          Fase 2
    space/             Fase 3
    chrono/            Fase 4
  ui/
    components.js      piezas de interfaz reutilizables
    charts.js          gráficas SVG
data/
  i18n_es.json  i18n_en.json
```

---

## El motor de correlación

Alinea la tabla de registros con la de snapshots por fecha y busca si tus días con síntomas coinciden con ciertos valores o cambios ambientales. Tres capas:

1. **Comparación de grupos** — separa los días según haya síntoma o no y compara la distribución de una variable ambiental entre ambos grupos.
2. **Correlación de Spearman** — entre la intensidad del síntoma y una variable, robusta a datos ruidosos y escalas subjetivas. Siempre con el tamaño de muestra a la vista.
3. **Desfase temporal** — prueba la variable del mismo día, de uno y dos días antes, y su cambio en 24 y 48 horas, para revelar efectos que anteceden al síntoma.

**Cuidado estadístico**: los hallazgos con muestra insuficiente se muestran atenuados y nunca como firmes. Cada resultado se presenta como *tu* patrón personal, no como una ley general.

---

## Base de datos

```sql
CREATE TABLE config    (clave TEXT PRIMARY KEY, valor TEXT);
CREATE TABLE registros (id INTEGER PRIMARY KEY, fecha TEXT, tipo TEXT,
                        intensidad INTEGER, notas TEXT);
CREATE TABLE snapshots (id INTEGER PRIMARY KEY, fecha TEXT, presion REAL,
                        temperatura REAL, humedad REAL, kp REAL,
                        viento_solar REAL, densidad_protones REAL,
                        amanecer TEXT, atardecer TEXT, fuente TEXT,
                        schumann REAL);
```

Valores por defecto de `config` (Guaymas, Sonora): latitud `27.9186`, longitud `-110.8989`, altitud `12`, zona horaria `America/Hermosillo`.

---

## Respaldo

Tus datos viven **solo en este navegador** y se borran si limpias sus datos. Son el activo más valioso de la app: **exporta la base con frecuencia** desde el ícono ⭳ de la cabecera o desde Ajustes. El archivo `.sqlite` se puede reimportar en cualquier momento o navegador.

---

## Despliegue en GitHub Pages

Al ser un sitio estático puro, funciona sin ajustes:

1. Sube el proyecto a un repositorio de GitHub.
2. *Settings → Pages* → rama `main`, carpeta raíz (`/`).
3. La app queda publicada en `https://<usuario>.github.io/<repo>/`.

Cuando tengas un dominio propio, apúntalo a Pages desde la misma configuración.

> Nota: NOAA solo expone Kp de ~8 días y viento solar de ~24 h, así que los snapshots del clima espacial se **acumulan** con cada sincronización. Las correlaciones ganan solidez con semanas de datos.
