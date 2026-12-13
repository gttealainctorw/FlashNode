# Pruebas de FlashNode 3.1 — Editor de código

Registro de las pruebas hechas para la versión 3.1 (especificación en `docs/PROMPT_FlashNode_3.1.md`). Se hicieron
tres pasadas de revisión de calidad; cada una encontró fallas que se corrigieron y se volvieron a probar (sección 4).

## 1. Resumen

| Revisión | Resultado |
|---|---|
| `npm test` (web) | **1424 pruebas en 75 archivos, todas pasan** (antes de la 3.1: 1309 en 72). 115 son nuevas del editor. |
| `npm run typecheck` | 0 errores, 0 advertencias (1427 archivos). |
| `npm run build:offline` | Correcto. CodeMirror queda en su propio *chunk* (`setup-*.js`, 581.7 kB, 194.8 kB gzip); el *chunk* inicial (`index-*.js`, 110.9 kB gzip) no contiene CodeMirror. El *chunk* del editor está en la precarga del *service worker* (funciona sin conexión). |
| `py -3.13 -m unittest discover -s tests` (escritorio) | 342 pruebas, todas pasan (sin cambios en el escritorio). |
| Navegador con la CSP de producción | 0 violaciones de CSP, 0 etiquetas `<style>`, 0 errores en consola, 0 recursos con error. |

## 2. Pruebas automáticas nuevas

### `src/lib/editor/workspace.test.ts` (modelo del espacio de trabajo)

- **Estado inicial y nombre automático:** empieza con un `main.py` vacío; pegar un sketch de Arduino lo renombra a
  `sketch/sketch.ino` y volver a Python lo regresa a `main.py`; no renombra si el lenguaje no se distingue, si el
  usuario ya nombró el archivo o si hay varios archivos.
- **Reglas de rutas:** rechaza nombre vacío, `../evil.py`, `/etc/passwd`, `C:/x.py`, caracteres inválidos (`<`, `?`),
  carpetas ignoradas (`.git/`, `node_modules/`), duplicados sin distinguir mayúsculas (`MAIN.PY`), choques archivo y
  carpeta (`lib`, `main.py/x.py`) y el límite de 200 archivos. Sugiere nombres libres (`main_2.py`,
  `sketch_2/sketch_2.ino`).
- **Archivos, pestañas y carpetas:** agregar, renombrar archivo o carpeta completa, eliminar archivo o carpeta,
  pestaña vecina al cerrar (derecha y luego izquierda), árbol con carpetas primero y orden natural, límites de tamaño.
- **Archivo de entrada:** `main.py` > `code.py` > `.ino` > otro `.py` que no sea `boot.py`.
- **Importar archivos:** reemplaza el archivo inicial intacto, agrega sufijo a los nombres repetidos, rechaza rutas
  inseguras y normaliza finales de línea de Windows.
- **Borrador:** ida y vuelta por JSON; rechaza borradores corruptos o de otra versión; descarta rutas inseguras y
  pestañas viejas de un borrador manipulado; nunca restaura más de lo que permiten los límites.
- **Puente con el plan:** el espacio se convierte en el mismo `RepoSnapshot` que una carpeta; un sketch se analiza
  como Arduino; un proyecto cargado abre solo sus archivos de texto; el demo de MicroPython abre todos sus archivos.
- **Plantillas:** no usan pines y son código válido (en español e inglés).

### `src/lib/editor/editor.test.ts` (lenguajes, diagnóstico, autocompletado, CSP, tema)

- **Lenguajes:** `.py`/`.pyi` → Python; `.ino`/`.cpp`/`.h`/`.c` → C++; el resto texto. Indentación 4 (Python) y 2 (C++).
- **Problemas de sintaxis:** los ejemplos válidos de MicroPython y el demo incluido dan 0 problemas. Casos con error y
  la línea esperada: `def f(:` (paréntesis sin cerrar, línea 1), `def f(x) x` (sintaxis, 1), `while True` sin `:` (1),
  `if x:` sin indentar (2), `print("hola"` seguido de más código (sin cerrar, 2, no la línea donde el parser se rinde),
  `(1, 2` (1), `[1, 2}` (no corresponde, 1), `x = 1)` (sobra, 1). Los paréntesis en comentarios y cadenas no cuentan;
  un problema por línea, en orden, con tope; C/C++ y texto no se diagnostican.
- **Autocompletado:** las listas de MicroPython y Arduino son solo nombres (ningún número ni dato de pin) e incluyen
  los nombres más usados; las palabras del documento se recolectan sin la que se está escribiendo.
- **Reemplazo de `style-mod`:** mismo orden que el original; todas las reglas dentro de la capa `codemirror`; mismas
  reglas que el original; se monta en una hoja construible adoptada por el documento, nunca en `<style>`.
- **Tema:** el fondo del editor es la superficie hundida de los *tokens* (oscuro y claro); cada color de sintaxis y los
  números de línea pasan WCAG AA (4.5:1) en ambos temas; el CSS no usa `url()`, `@import` ni nada que bloquee la CSP.

### `src/state/editor.test.ts` (estado y textos)

- Borrador: estado inicial, restauración, borrador corrupto, guardado diferido e inmediato, aviso si el navegador no
  deja guardar.
- "Solo esta pestaña" mueve el borrador a `sessionStorage` y lo borra de `localStorage`.
- Pegar un sketch devuelve la ruta nueva; los errores del explorador se vuelven claves de traducción.
- Plantillas, importar y vaciar recargan el editor; crear o renombrar archivo **no** lo recarga (se conservan el foco
  y el historial de deshacer).
- Abrir un proyecto cargado pone primero el archivo de entrada; un proyecto sin archivos de texto no toca el editor.
- Textos: cada clave usada existe en español e inglés; las familias dinámicas (`editor.problem.*`, `editor.lang.*`)
  están completas; los textos de la antigua caja "Pegar" ya no existen.

## 3. Pruebas en el navegador

Servidor: `vite preview` (`.claude/launch.json`, configuración `web-preview`) en `http://localhost:4173/?demo=esp32s3`.
Se confirmó con `curl -I` que envía el mismo encabezado `Content-Security-Policy` que producción. Antes de cada recarga
se borró el *service worker* para no probar un build viejo.

| # | Prueba | Resultado |
|---|---|---|
| 1 | Abrir Proyecto → Editor con la CSP de producción | Editor con estilos y colores; 0 `<style>`; hoja adoptada con `@layer codemirror`; 0 violaciones (escucha de `securitypolicyviolation`); consola limpia. |
| 2 | Pegar un sketch de Arduino en el editor vacío | El archivo pasa a `sketch/sketch.ino`; Analizar → "Sketch de Arduino". |
| 3 | Recargar la página | El borrador se restaura. |
| 4 | Plantilla MicroPython | Abre `main.py` con código sin pines. |
| 5 | Paréntesis sin cerrar en la línea 10 | Panel Problemas: "Este paréntesis nunca se cierra · Línea 10, columna 5"; clic lleva a la línea. |
| 6 | `Alt+↑`, `Ctrl+Z` | Mueve la línea y la deshace. |
| 7 | `Ctrl+/` | Comenta y descomenta. |
| 8 | `Ctrl+H` | Panel de buscar y reemplazar en español, 3 coincidencias. |
| 9 | `Ctrl+G` | Va a la línea 6. |
| 10 | `Ctrl+Espacio` | Sugiere `ticks_diff` (lista de MicroPython). |
| 11 | `Ctrl+S` | Guarda el borrador ("Borrador guardado") sin abrir "Guardar página". |
| 12 | Nuevo archivo `../malo.py` | Muestra el error de ruta junto al cuadro de nombre; no se crea. |
| 13 | Nuevo archivo `lib/sensor.py` | Crea la carpeta `lib` y el archivo; el foco queda en el editor. |
| 14 | `Enter` después de `def …:` | Indenta 4 espacios. |
| 15 | `F2` sobre un archivo | Selecciona solo el nombre sin extensión; tras renombrar, el historial de deshacer sigue. |
| 16 | `Supr` sobre una carpeta | Diálogo de confirmación con la lista de archivos; se borra todo al aceptar. |
| 17 | Cambiar a tema claro en vivo | El editor cambia de colores al momento; legible. |
| 18 | Móvil 375 px | El explorador empieza oculto; sin desbordamiento horizontal; se puede escribir. |
| 19 | Archivos → abrir `main.py` de la placa demo | Se abre en el mismo editor con resaltado; `Ctrl+S` pasa de "cambios sin guardar" a "guardado". |
| 20 | Demo MicroPython → "Editar en el editor" | Abre 5 archivos; Analizar → MicroPython, 5 archivos, 4 valores de configuración. |
| 21 | CodeMirror no carga (se renombró a propósito `setup-*.js` en `dist/`, y se restauró después) | Queda un `<textarea>` con el contenido y el aviso "No se pudo cargar el editor completo…"; se puede escribir y analizar. |
| 22 | Interruptor "Solo esta pestaña" | El borrador pasa de `localStorage` a `sessionStorage` y desaparece de `localStorage`. |
| 23 | "Editar en el editor" con código en el editor | Pide confirmación; "Cancelar" deja el código intacto. |
| 24 | Barra de herramientas en escritorio, después de compactarla | Cabe en una sola fila. |
| 25 | Build final (3.1.0) | Ajustes muestra la versión 3.1.0; el editor carga con 0 violaciones de CSP y 0 recursos con error. |

Al terminar se borraron las claves `flashnode.editor.v1` y `flashnode.editor.remember` del navegador de pruebas y se
regresó al tema oscuro y al tamaño de escritorio.

## 4. Fallas encontradas y corregidas

| Pasada | Falla | Corrección |
|---|---|---|
| 1 | El chequeo de tipos marcaba `f.load` posiblemente indefinido. | Se valida antes de usarlo. |
| 1 | La prueba del tema fallaba en Windows por los finales de línea CRLF de `tokens.css`. | Se normalizan los finales de línea en la prueba. |
| 1 | El color de los números de línea del tema oscuro tenía contraste 4.32:1 (< 4.5). | `--ed-gutter` pasa de `#6f7a85` a `#7d8893`. |
| 1 | Un paréntesis sin cerrar se reportaba varias líneas después, donde el parser se rinde. | Nuevo análisis de paréntesis que marca el paréntesis que abre; los errores en cascada se descartan; tipos de problema `unclosed` y `unmatched` con mensaje propio. |
| 2 | CodeMirror reemplazaba la lista de clases del elemento raíz y quitaba `fn-cm`: margen blanco y sin colores. | La clase se agrega con `EditorView.editorAttributes`. |
| 2 | Al crear un archivo el editor se volvía a montar y el foco se perdía. | Crear o renombrar ya no recarga el editor; el foco espera a que el editor esté listo. |
| 2 | La barra de herramientas ocupaba dos filas. | Vaciar y Maximizar como iconos con nombre accesible; "Abrir" corto. |
| 3 | "Editar en el editor" reemplazaba el borrador sin preguntar. | Diálogo de confirmación. |
| 3 | El borrador (que puede tener contraseñas de Wi-Fi) siempre quedaba en `localStorage`. | Interruptor "Solo esta pestaña" (`sessionStorage`). |
| 3 | Un proyecto sin archivos de texto no daba ningún aviso. | Mensaje propio; el editor no cambia. |
| 3 | Después de borrar el archivo abierto, el editor podía conservar su estado. | `forget()` limpia el archivo actual. |
| 3 | La barra de estado decía "1 archivos". | Clave en singular. |

## 5. Lo que no se pudo verificar

- **Autocierre de paréntesis al escribir:** la herramienta de automatización inserta el texto sin eventos de tecla,
  así que la extensión `closeBrackets` (la estándar de CodeMirror) no se dispara. Se probó el emparejado visual, no el
  autocierre.
- **Safari / iOS:** no hubo navegador WebKit disponible. Las hojas construibles están en Safari desde la 16.4; en
  navegadores sin ellas `styleMod.ts` usa el método original, que la CSP bloquearía (se espera un editor sin estilos
  pero usable; no se comprobó).
- **Placa real:** el guardado desde *Archivos* se probó con la placa simulada del modo demo, no con una placa por USB.
