# Prompt maestro: FlashNode 3.1 — Editor de código

Este documento es la especificación de la versión 3.1. Describe una sola mejora: convertir la parte de **cargar código** de la pestaña *Proyecto* (antes, un `<textarea>` simple en la opción "Pegar") en un **editor de código al estilo de Visual Studio Code**, y usar ese mismo editor para los archivos de la placa en la pestaña *Archivos*. El registro de pruebas está en `docs/PRUEBAS_FlashNode_3.1.md`.

## 0. Reglas

1. **Solo la web** (`web/`). La app de escritorio no cambia: `version.json` sigue en 3.0.0 para que el aviso de actualización del escritorio no anuncie una versión sin instalador nuevo. La web pasa a 3.1.0 (`web/package.json`).
2. **Seguridad primero.** La CSP estricta de `public/_headers` **no se relaja**: nada de `unsafe-inline`, `unsafe-eval`, nonces ni CDNs. Todo se empaqueta con Vite. Nada de `innerHTML`, `{@html}`, `eval` ni `setAttribute('style', …)` (lo vigila `src/security.test.ts`).
3. **El código del usuario no sale del navegador.** El editor no hace peticiones de red; el borrador se guarda solo en este navegador (`localStorage`, o `sessionStorage` si el usuario elige "Solo esta pestaña").
4. **Sin datos de hardware inventados.** Las plantillas no usan pines (el pin del LED cambia entre placas y GPIO2, el que se suele suponer, es pin de arranque en ESP32 y C3): solo escriben por el puerto serie con APIs presentes en todo ESP32. El autocompletado lista nombres de API, nunca números de pin.
5. **Interfaz en español primero**, con inglés completo. Cada clave nueva va en `repoEn` y `repoEs` (o `mpyEn`/`mpyEs`); el tipado hace fallar el build si falta una traducción.
6. **Las pruebas deben pasar:** `npm test`, `npm run typecheck` y `npm run build:offline` en `web/`; `py -3.13 -m unittest discover -s tests` en la raíz.
7. **Accesible:** se puede usar todo con teclado; el editor tiene nombre accesible; `Esc` y luego `Tab` sale del editor (la tecla `Tab` indenta).
8. **No se agregan coautores ni créditos** de herramientas en commits, documentación ni código.

## 1. Objetivo

Que escribir, pegar o retocar código para la placa se sienta como en VS Code, sin salir de FlashNode:

- un **explorador de archivos** (proyecto de varios archivos: `main.py`, `boot.py`, `lib/…`, sketches `.ino` con `.h`/`.cpp`);
- **pestañas** de archivos abiertos;
- **resaltado de sintaxis**, números de línea, plegado, línea activa, pares de paréntesis, autocierre;
- los **atajos de VS Code** que la gente ya conoce;
- **autocompletado** con APIs de MicroPython y Arduino;
- **problemas** (errores de sintaxis de Python) marcados en el margen y en un panel;
- una **barra de estado** (línea y columna, lenguaje, indentación, codificación, tamaño, problemas);
- y que **Analizar** siga llevando el proyecto al mismo plan determinista que una carpeta o un ZIP.

## 2. Motor del editor

- **CodeMirror 6** (`@codemirror/*`, `@lezer/highlight`), con `lang-python` y `lang-cpp`. Se descarta Monaco: pesa varios MB, necesita *web workers* y estilos en línea incompatibles con la CSP.
- **Carga diferida:** CodeMirror se importa con `import()` solo cuando se monta un editor. Mientras carga (o si falla) se muestra un `<textarea>` con el mismo contenido, así nunca se pierde lo escrito.
- **CSP:** `style-mod` (la librería de estilos de CodeMirror) inserta una etiqueta `<style>` en el documento, que `style-src 'self'` bloquea. Se sustituye con un alias de Vite por `src/lib/editor/styleMod.ts`, que expone la misma API pero monta las reglas en una **hoja de estilo construible** (`document.adoptedStyleSheets`), permitida por la CSP. CodeMirror escribe los estilos por elemento con CSSOM (`style.cssText`), que también está permitido.
- **Colores:** el resaltado usa `classHighlighter` (clases `tok-*`) y todo el aspecto vive en un CSS estático que lee los *tokens* del tema (`--surface-sunken`, `--text`, `--accent`…). Funciona en tema oscuro y claro, y los colores de sintaxis pasan **WCAG AA** contra el fondo del editor (prueba automática).

## 3. Funciones

### 3.1 Espacio de trabajo (Proyecto → Editor)

La opción "Pegar" se llama ahora **Editor**. Contiene:

| Zona | Qué hace |
|---|---|
| **Explorador** | Árbol de carpetas plegable. Nuevo archivo (acepta rutas como `lib/sensor.py`), renombrar (`F2`), eliminar (`Supr`, con confirmación), abrir archivos del equipo (botón o arrastrar y soltar). Marca el archivo de entrada (`main.py` o el `.ino`). En pantallas angostas se pliega. |
| **Pestañas** | Un archivo abierto por pestaña; cerrar con la ✕ o con clic central. |
| **Editor** | CodeMirror con la configuración de la sección 3.2. |
| **Problemas** | Lista de errores de sintaxis; clic lleva a la línea. |
| **Barra de estado** | `Lín 12, Col 5`, selección, cursores, lenguaje, `Espacios: 4`, `UTF-8`, `LF`, tamaño, número de problemas, número de archivos, estado del borrador ("Borrador guardado") y el interruptor **Guardar en este navegador / Solo esta pestaña**. |
| **Barra de herramientas** | Una sola fila: mostrar u ocultar el explorador, **Nuevo archivo**, **Abrir** (archivos del equipo), **Plantilla** (MicroPython, Arduino), **Atajos** (lista de atajos), **Vaciar** (con confirmación) y **Maximizar** como iconos con nombre accesible, y **Analizar** como acción principal. |

Comportamiento:

- **Primer archivo automático:** el espacio empieza con un `main.py` vacío. Mientras sea el único archivo y el usuario no lo haya renombrado, si el contenido parece un sketch de Arduino se renombra solo a `sketch/sketch.ino` (y al revés). Así pegar código funciona igual que antes.
- **Rutas seguras:** los nombres pasan por `normalizeRelPath` (sin `..`, sin rutas absolutas, sin carpetas ignoradas como `.git` o `node_modules`); no se permiten duplicados.
- **Límites:** hasta 200 archivos y 512 KiB de texto en total; se avisa antes de pasarse.
- **Borrador:** se guarda en `localStorage` (`flashnode.editor.v1`) unos instantes después de cada cambio, y se restaura al volver. `Ctrl+S` guarda el borrador al momento (y evita el diálogo "Guardar página" del navegador).
- **Privacidad del borrador:** el código suele llevar contraseñas de Wi-Fi o claves. El interruptor de la barra de estado cambia entre **Guardar en este navegador** (`localStorage`, sobrevive al cierre del navegador) y **Solo esta pestaña** (`sessionStorage`, se borra al cerrar la pestaña). Al cambiar, el borrador se mueve al nuevo lugar y se borra del anterior; la elección se guarda en `flashnode.editor.remember`.
- **Analizar** construye el `RepoSnapshot` con `buildSnapshot` (mismas reglas que carpeta y ZIP), con `source: { type: 'paste', language }`, donde el lenguaje sale del archivo de entrada.
- **Editar en el editor:** un proyecto cargado desde GitHub, ZIP o carpeta se puede abrir en el editor (solo sus archivos de texto) para retocarlo y volver a analizarlo. Si el editor ya tiene código, se pide confirmación antes de reemplazarlo; si el proyecto no tiene archivos de texto, se avisa y el editor no cambia.

### 3.2 Configuración de CodeMirror

Números de línea, plegado, línea activa, historial (deshacer/rehacer), selección múltiple, autocierre y emparejado de paréntesis, indentación al presionar Enter, búsqueda y reemplazo, resaltado de coincidencias, autocompletado y *lint*.

Atajos (los mismos que VS Code):

| Atajo | Acción |
|---|---|
| `Ctrl+F` / `Ctrl+H` | Buscar / buscar y reemplazar |
| `Ctrl+G` | Ir a la línea |
| `Ctrl+D` | Seleccionar la siguiente coincidencia |
| `Ctrl+Shift+L` | Seleccionar todas las coincidencias |
| `Ctrl+/` | Comentar o descomentar |
| `Alt+↑` / `Alt+↓` | Mover línea |
| `Shift+Alt+↑` / `Shift+Alt+↓` | Duplicar línea |
| `Ctrl+Shift+K` | Borrar línea |
| `Ctrl+]` / `Ctrl+[`, `Tab` / `Shift+Tab` | Indentar / quitar indentación |
| `Ctrl+Espacio` | Autocompletar |
| `Ctrl+S` | Guardar (borrador en Proyecto; en la placa en Archivos) |

Indentación: 4 espacios en Python, 2 en C/C++.

### 3.3 Autocompletado

Palabras del propio archivo + listas fijas de API:

- **MicroPython:** módulos (`machine`, `time`, `network`, `neopixel`, `dht`, `esp32`, `ubinascii`, `ujson`…), clases (`Pin`, `PWM`, `ADC`, `I2C`, `SPI`, `UART`, `Timer`, `WLAN`…) y funciones comunes (`sleep_ms`, `ticks_ms`, `ticks_diff`…).
- **Arduino/ESP32:** `pinMode`, `digitalWrite`, `digitalRead`, `analogRead`, `delay`, `millis`, `Serial.begin`, `Serial.println`, `WiFi.begin`, constantes `HIGH`, `LOW`, `INPUT_PULLUP`…

### 3.4 Problemas (diagnóstico)

- **Python:** tres tipos de problema, con un mensaje claro para cada uno:
  - **Paréntesis sin cerrar** (`(`, `[`, `{`): "Este paréntesis nunca se cierra", marcado en el paréntesis que abre y no en la línea donde el parser se da cuenta, que suele ser varias líneas después.
  - **Paréntesis de más o que no corresponde** (`)` sin abrir, `(]`): "Este paréntesis no cierra nada".
  - **Error de sintaxis:** cada nodo de error del árbol de `@lezer/python`, uno por línea. Los errores que el parser reporta después del primer paréntesis sin cerrar se descartan, porque son consecuencia de ese.
  - Los paréntesis dentro de comentarios y cadenas (incluidas las de triple comilla y los escapes) se ignoran. Máximo 100 problemas.
  - Los ejemplos válidos de MicroPython del repositorio no deben dar ningún problema (prueba automática).
- **C/C++:** no se diagnostica (el preprocesador de Arduino genera falsos positivos); solo resaltado.

### 3.5 Archivos de la placa

El diálogo de edición de *Archivos* usa el mismo componente `CodeEditor`, con el lenguaje según la extensión. `Ctrl+S` guarda en la placa (escritura verificada, como antes) y se conservan "Guardar y ejecutar" y la confirmación al descartar cambios.

## 4. Arquitectura

```
web/src/lib/editor/
  styleMod.ts        // reemplazo de style-mod compatible con la CSP (alias en vite.config.ts)
  workspace.ts       // modelo puro: archivos, rutas, límites, renombre automático, árbol, snapshot, serialización
  languages.ts       // lenguaje e indentación por extensión
  completions.ts     // listas de API de MicroPython y Arduino
  diagnostics.ts     // árbol de lezer → diagnósticos
  setup.ts           // extensiones de CodeMirror (se carga con import())
web/src/state/editor.svelte.ts   // estado del espacio de trabajo + borrador en localStorage
web/src/panels/editor/
  CodeEditor.svelte  // envoltorio de CodeMirror con respaldo en <textarea>
  Workspace.svelte   // explorador + pestañas + editor + problemas + barra de estado
  editor.css         // tema estático (tokens del diseño)
```

Lo puro (`workspace.ts`, `languages.ts`, `completions.ts`, `diagnostics.ts`, `styleMod.ts`) se prueba en Node con Vitest.

## 5. Criterios de aceptación

1. `npm test`, `npm run typecheck`, `npm run build:offline` y las pruebas de Python pasan.
2. Con la CSP de producción (`vite preview` envía los mismos encabezados), el editor se ve con estilos y **la consola no muestra violaciones de CSP**.
3. Pegar un sketch de Arduino en el editor vacío lo convierte en `sketch/sketch.ino` y Analizar lo detecta como Arduino; pegar MicroPython da `main.py`.
4. Un proyecto de varios archivos (`main.py` + `lib/…`) se analiza y sube igual que una carpeta.
5. Recargar la página conserva el borrador.
6. Todos los atajos de la tabla 3.2 funcionan.
7. Tema oscuro y claro legibles; colores de sintaxis con contraste AA.
8. En móvil (375 px) el editor se puede usar y el explorador se pliega.
9. Si CodeMirror no carga, queda un `<textarea>` funcional.
10. El bundle inicial no crece de forma notable: CodeMirror va en un *chunk* aparte.
11. Con "Solo esta pestaña" el borrador vive en `sessionStorage` y no queda nada en `localStorage`.
12. "Editar en el editor" no reemplaza código del editor sin preguntar.
