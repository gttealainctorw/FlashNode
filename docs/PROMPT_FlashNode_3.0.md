# Prompt maestro: FlashNode 3.0

Este documento es la especificación que reciben los agentes que implementan FlashNode 3.0. Lo planifica y audita Opus 5.5; lo implementa Sonnet 5.5 con esfuerzo alto. La propuesta que lo originó está en `docs/PROPUESTA_FlashNode_3.0.md`.

## 0. Reglas para todos los agentes

1. **La web es la prioridad.** FlashNode Web (`web/`) debe tener **todo lo que tiene la app de escritorio y más**. La app de escritorio recibe en esta ronda solo el rediseño visual (sección 8).
2. **No hagas commits ni pushes.** Opus revisa y hace el commit.
3. **Toca solo tus archivos.** Cada agente tiene una lista de carpetas propias (sección 9). En archivos compartidos usa solo `Edit` con cambios pequeños y nunca `Write` sobre un archivo que otro agente pueda estar editando.
4. **Las pruebas deben pasar:** `npm test`, `npm run typecheck` y `npm run build:offline` en `web/`; `py -3.13 -m unittest discover -s tests` en la raíz para escritorio. Si falla algo de otro agente que sigue trabajando, repórtalo y no lo "arregles".
5. **Seguridad primero** (sección 7). Nada de `eval`, `innerHTML` con datos externos ni CDNs: todo va empaquetado. La CSP estricta no se relaja salvo lo listado en 7.3.
6. **Interfaz en español primero**, con inglés completo. Textos claros y cortos, sin jerga innecesaria.
7. **Nada de datos personales** en código, pruebas ni ejemplos.
8. **No inventes datos de hardware.** Offsets, IDs de chip, pines y similares salen de esptool, de la documentación de Espressif o del código existente (`web/src/lib/chips.ts`, `app/chips.py`). Si algo no se puede verificar, déjalo marcado con `// VERIFY:` y menciónalo en tu reporte.
9. Al terminar, entrega un reporte: qué hiciste, archivos tocados, pruebas (con su salida), qué no pudiste verificar y riesgos.

## 1. Objetivo

Que FlashNode sea la herramienta que la gente escoge para sus ESP32:

- **"Del repo a la placa":** pegas un link de GitHub, una carpeta, un ZIP o código, o describes lo que quieres, y termina grabado y funcionando.
- **IA con la clave del propio usuario**, sugiriendo primero opciones **gratis**, de preferencia **chinas**.
- **Un aspecto 3D, innovador y profesional** que no parezca una plantilla genérica hecha con IA.
- **Varias placas a la vez, pruebas de hardware, recetas para el aula, historial** y todo lo que ya hace la app de escritorio.
- Publicada gratis en **Cloudflare Pages**, con **Pages Functions** para lo que necesita un servidor.

## 2. Identidad visual 3D ("innovador y profesional")

### 2.1 Concepto

**"Banco de pruebas":** la placa del usuario es la protagonista y se muestra como un **modelo 3D en tiempo real** que reacciona a lo que pasa. Alrededor va una interfaz de instrumento de laboratorio: precisa, densa en información útil, sin adornos.

### 2.2 Escena 3D (Three.js, cargada de forma diferida)

- **Modelo procedural de la placa**, construido con geometrías de Three.js; no se descargan modelos externos. Lleva:
  - PCB con bisel y máscara de soldadura oscura, y vías y pistas como textura generada en un `CanvasTexture`;
  - módulo con blindaje metálico y la etiqueta grabada con el **chip detectado real** (p. ej. "ESP32-S3"), también en un `CanvasTexture`;
  - antena en la PCB, conector USB-C metálico, botones BOOT y EN, LEDs de encendido y de usuario, y tiras de pines dorados.
- **Tres formatos de placa** según el chip: `devkit-wide` (ESP32 clásico DevKitC), `devkit-narrow` (S3/C6 DevKitC) y `mini` (C3/S3 tipo SuperMini/Zero).
- **Materiales PBR** (`MeshStandardMaterial`/`MeshPhysicalMaterial`) con iluminación de estudio usando `RoomEnvironment` + PMREM, sin HDR externos, y sombra de contacto suave.
- **Estados animados:**

  | Estado | Qué se ve |
  |---|---|
  | `idle` | Giro lento tipo tornamesa; leve paralaje con el ratón |
  | `connecting` | El cable USB-C se acerca y se conecta |
  | `detected` | La etiqueta cambia al chip real y aparecen llamadas ancladas al modelo: "Flash 8 MB" sobre el chip de memoria, "USB nativo" sobre el puerto |
  | `flashing` | Pulsos de luz recorren las pistas del USB al módulo (shader GLSL propio); anillo de progreso alrededor del módulo; LED parpadeando |
  | `verifying` | Barrido de luz sobre el módulo |
  | `done` | El LED se queda verde y la cámara hace un movimiento suave de cierre |
  | `error` | El LED se pone rojo; sin sacudidas |

- **Llamadas (callouts)** en HTML superpuesto, posicionadas proyectando puntos 3D, para que el texto quede nítido y accesible.
- **Rendimiento:**
  - se dibuja solo cuando algo cambia o hay animación activa;
  - DPR máximo de 2;
  - se pausa cuando la pestaña está oculta;
  - con `prefers-reduced-motion` se muestra una imagen fija;
  - sin WebGL se usa una ilustración SVG isométrica de respaldo;
  - Three.js se carga con `import()` después del primer pintado y la primera pantalla funciona sin él.
- **API del módulo** (contrato fijo; el shell la consume así):

```ts
// web/src/three/stage.ts
export type StagePhase = 'idle'|'connecting'|'detected'|'flashing'|'verifying'|'done'|'error';
export type FormFactor = 'devkit-wide'|'devkit-narrow'|'mini';
export interface StageState {
  phase: StagePhase;
  chip?: string;            // "ESP32-S3"
  formFactor?: FormFactor;  // por defecto según el chip
  progress?: number;        // 0..1 (flashing/verifying)
  flashSizeMB?: number;
  psramMB?: number;
}
export type CalloutAnchor = 'module'|'flash'|'usb'|'led'|'antenna'|'pins'|'boot';
export interface StageCallout { id: string; anchor: CalloutAnchor; text: string; tone?: 'info'|'ok'|'warn'|'err' }
export interface BoardStage {
  setState(s: Partial<StageState>): void;
  setCallouts(c: StageCallout[]): void;
  setTheme(t: 'dark'|'light'): void;
  resize(): void;
  snapshot(width?: number, height?: number): Promise<Blob>; // PNG para etiquetas/compartir
  dispose(): void;
}
export function isWebGLAvailable(): boolean;
export function createBoardStage(canvas: HTMLCanvasElement, overlay: HTMLElement,
  opts?: { reducedMotion?: boolean; theme?: 'dark'|'light' }): BoardStage;
export function formFactorForChip(chip: string): FormFactor;
```

### 2.3 Interfaz alrededor de la escena

- **Profundidad real, no "glassmorphism":** superficies en capas con sombras físicas, bordes finos y luz que viene de arriba. Se prohíben los degradados morados, los blurs de vidrio, los emojis como iconos, los textos de marketing genéricos ("Supercharge your…") y los bordes de 16 px o más en todo.
- **Paleta oscura "grafito" (por defecto):**

  | Uso | Color |
  |---|---|
  | Fondo | `#0B0D10` |
  | Superficies | `#12161B`, `#171C22` |
  | Bordes | `#262D36` |
  | Texto | `#E8ECEF`, `#9AA4AE` (secundario) |
  | Acento único "ámbar fósforo" | `#FFB020` (acciones principales, progreso, foco) |
  | Estados | ok `#3DDC97` · error `#FF5A4F` · info `#5AB0FF` · aviso `#FFB020` |

- **Tema claro "hoja técnica":** papel `#F4F1EA`, tinta `#14171A`, acento `#D9480F`. Debe pasar WCAG AA en ambos temas (contraste mínimo de 4.5:1 en texto normal).
- **Tipografía:** IBM Plex Sans para la interfaz e IBM Plex Mono para datos (direcciones, baudios, MAC, logs), auto-hospedadas con `@fontsource`. Números tabulares en datos que cambian.
- **Forma:** radios de 4–6 px; etiquetas técnicas pequeñas en mayúsculas con espaciado (`PORT`, `CHIP`, `FLASH`); rejilla de 4 px; iconos SVG propios de trazo de 1.5 px, coherentes entre sí.
- **Microinteracciones con sentido:**
  - el LED de estado de la barra superior refleja la conexión real;
  - el progreso muestra bytes, velocidad y tiempo restante;
  - los atajos de teclado son visibles (`D` detectar, `F` grabar, `Esc` detener).
- **Diseño responsivo:**
  - escritorio: barra de estado arriba; escena 3D y datos de la placa a la izquierda; panel de tareas con pestañas a la derecha;
  - tablet y móvil: escena arriba (más baja), pestañas como barra inferior;
  - sin desbordes a 360 px de ancho.
- **Accesibilidad:** todo se puede usar con teclado, con foco visible en ámbar, roles ARIA y anuncios en vivo del progreso. La escena 3D es decorativa (`aria-hidden`) y su información se repite en texto.

## 3. Arquitectura web 3.0

- **Svelte 5** (runes) + TypeScript + Vite 8. La lógica probada de `web/src/lib/` se conserva; se reescribe la capa de interfaz (`src/ui/*` se sustituye por componentes Svelte).
- **Estructura:**

```
web/
  src/
    app/            Shell: App.svelte, barra de estado, pestañas, router por hash (#/grabar, #/proyecto…)
    design/         Tokens CSS, tipografía, iconos SVG, componentes base (Button, Field, Tabs, Dialog, Toast, Progress, Segmented, Select, Badge, Kbd)
    three/          Escena 3D (sección 2.2)
    state/          Estado global con runes (*.svelte.ts): sesiones, tema, idioma, ajustes
    lib/            Lógica pura y probada (existente + nueva por módulo)
      session/      SessionManager: N placas, cada una con su puerto y un candado exclusivo (flash / monitor / REPL)
      mpy/          MicroPython: REPL raw, archivos, Wi-Fi, pruebas (agente C)
      ai/           Proveedores de IA, prompts y validación de respuestas (agente D)
      repo/         Análisis de repos y releases de GitHub, ZIP y carpetas (agente D)
      pins/         Base de datos de pines por chip (agente D)
      fleet/        Multiplaca, recetas, historial, QR y reportes (agente E)
    panels/         Un archivo .svelte por pestaña: Flash, Project, Files, Monitor, Test, Classroom, History, Settings
    i18n/           core.ts + un archivo por módulo (mpy.ts, ai.ts, fleet.ts) que se fusionan
  functions/        Cloudflare Pages Functions (agente D)
    api/proxy.ts           Proxy con lista blanca: releases y zipballs de GitHub, *.github.io, micropython.org/pi y /resources/firmware (GET /api/proxy?url=…)
    api/ai/relay.ts        Relé CORS para proveedores de IA sin CORS
    api/ai/free.ts         Modo "sin clave" con Workers AI (cupo diario)
```

- **SessionManager** (lo crea el agente A, lo usan todos):
  - `sessions`: lista reactiva de placas conectadas.
  - `active`: la placa seleccionada.
  - `connect()`: pide un puerto con Web Serial.
  - `session.withLoader(fn)`: ESPLoader de esptool-js, con candado.
  - `session.withRaw(fn)`: lectura/escritura serie directa, con candado; sobre esto se construye el REPL.
  - `session.info`: chip, MAC, flash, PSRAM, revisión y características.
  - `session.events`: progreso, log y fase.
  - El candado impide que el monitor, el REPL y el grabado se pisen; si algo ocupa la placa, se muestra quién la está usando.
- **Registro de pestañas** en `src/panels/index.ts`. El agente A deja creados los archivos de las pestañas futuras con un estado "Próximamente" para que los demás agentes solo editen su propio archivo.

## 4. Funciones

### 4.1 Paridad con la app de escritorio (agente A)

- **Catálogo MicroPython** con SHA-256, como ahora.
- **Firmware propio:** un `.bin` con dirección sugerida, o una carpeta de build ESP-IDF/PlatformIO (`flasher_args.json`) por arrastre o selector de carpeta.
- **Validaciones antes de grabar,** como hoy (`lib/image.ts`, `lib/flasherArgs.ts`).
- **Opciones:** velocidad (115200–921600, con vuelta automática a 115200 si falla), borrar antes o no, y **respaldo** de la flash completa antes de borrar (descarga de `.bin` con nombre que incluye MAC y fecha).
- **Botón Detener** que cancela de verdad y deja la placa en un estado seguro.
- **Datos de la placa:** MAC, flash, PSRAM, revisión, cristal y características.
- **Reporte CSV** (con la protección contra inyección de fórmulas que ya tiene la app de escritorio) y exportación del log.
- **Modo taller** (solo durante la sesión): detectar, grabar y repetir sin clics extra.
- **Monitor serie** y **tema claro/oscuro**, como ahora.

### 4.2 MicroPython en la placa (agente C)

- **REPL raw robusto:** Ctrl-A/Ctrl-B/Ctrl-D, modo *raw paste* cuando la placa lo soporta, y tiempos de espera y recuperación si la placa está ejecutando un programa (Ctrl-C).
- **Administrador de archivos:**
  - árbol, subir (también arrastrando carpetas), bajar, editar texto en un editor simple con resaltado básico, borrar, renombrar y crear carpetas;
  - espacio libre (`os.statvfs`);
  - transferencias por bloques con verificación de hash.
- **Ejecutar o detener** un archivo y reinicio suave.
- **Librerías sin Wi-Fi en la placa:** se buscan en el índice de micropython-lib (`micropython.org/pi/v2`, con el proxy si no tiene CORS) y se suben por serie a `/lib`.
- **Wi-Fi después de grabar:**
  - la placa escanea las redes y el usuario elige una;
  - se escribe `wifi.json` más un `boot.py` mínimo que conecta;
  - se prueba la conexión y se muestran la IP y el RSSI;
  - para firmwares con **Improv serial** (ESPHome, WLED) se usa el protocolo Improv.
- **Prueba de placa** (script MicroPython que devuelve JSON):
  - chip, frecuencia y temperatura (si existe);
  - flash según el firmware y RAM/PSRAM libre;
  - escaneo Wi-Fi (número de redes y mejor RSSI) y escaneo BLE (si existe);
  - escaneo I2C en los pines por defecto del chip;
  - parpadeo del LED (pin elegido o adivinado según la placa).
  - Resultado: un "Certificado de prueba" con QR, imprimible y descargable en PNG.
- **Detector de flash falsa** (usa esptool-js, no MicroPython):
  - lee el JEDEC ID y compara el byte de capacidad con el tamaño que la placa dice tener;
  - prueba profunda opcional, solo con confirmación y después del respaldo: escribe un patrón único en el último sector del tamaño declarado y lo busca en direcciones "espejo" (tamaño/2, tamaño/4…) para detectar que la memoria se repite;
  - restaura el sector al terminar.
- Todo con la placa bloqueada por el candado de sesión y con mensajes claros si la placa no tiene MicroPython (ofrecer instalarlo).

### 4.3 Del repo a la placa e IA (agente D)

**Análisis determinista** (`lib/repo/`, sin IA):

- **Entradas:** URL de GitHub (repo, rama/ruta, release o archivo), ZIP, carpeta o código pegado.
- **Tipos que detecta:**
  - releases con `.bin` (elige por chip en el nombre, "merged"/"factory" y tamaño);
  - `manifest.json` de ESP Web Tools;
  - `flasher_args.json`;
  - MicroPython (`main.py`, `boot.py`, `lib/`) y CircuitPython (`code.py`);
  - Arduino (`.ino`), PlatformIO (`platformio.ini`, con lista de entornos) y ESP-IDF (`CMakeLists.txt` con `idf_component_register` o `project.cmake`).
- **Acceso a GitHub:**
  - `api.github.com` y `raw.githubusercontent.com` directo (tienen CORS);
  - assets de releases y zipballs a través de `functions/api/proxy`;
  - límite de 60 consultas por hora sin token, con token opcional del usuario guardado como la clave de IA.
- **Resultado:** un "plan" con qué se graba, dónde, qué archivos se suben y qué datos faltan. Antes de grabar pasa por las validaciones de siempre.
- **Proyectos que necesitan compilarse** (Arduino, PlatformIO, ESP-IDF) en la web:
  - explicarlo con claridad;
  - si el repo tiene releases, ofrecerlos;
  - si es un sketch sencillo, ofrecer **"Convertir a MicroPython con IA"** (experimental, con diff);
  - si no, recomendar la app de escritorio.

**IA** (`lib/ai/`). Proveedores, en el orden en que se sugieren:

| Proveedor | Costo | Notas verificadas el 10 de diciembre de 2026 |
|---|---|---|
| **Z.ai GLM-4.7-Flash** (China/Singapur) — **recomendado** | Gratis | `docs.z.ai` lo lista como gratis, junto con GLM-4.5-Flash y **GLM-4.6V-Flash (visión)**. Base: `https://api.z.ai/api/paas/v4`, `Authorization: Bearer`. **Su preflight CORS no devuelve `Access-Control-Allow-Origin`**, así que va por `api/ai/relay`. Los IDs exactos en minúsculas (`glm-4.7-flash`…) no están verificados: deben ser editables. |
| **GLM-4.7-Flash en Cloudflare Workers AI** ("Probar sin clave") | Gratis para el usuario | Usa el cupo gratis de la cuenta de Cloudflare (10,000 neuronas al día, compartidas por todos los usuarios). Según el catálogo de Workers AI de la cuenta (10 de diciembre de 2026): texto con `@cf/zai-org/glm-4.7-flash` (131k de contexto, **no** exige el plan de pago) y visión con `@cf/qwen/qwen3.8-27b` (tampoco lo exige). `glm-5.3` y `deepseek-v4.1-flash` sí exigen el plan de pago: no usarlos. Límite por IP. |
| **SiliconFlow** (China) | Gratis (modelos pequeños: Qwen3-8B, GLM-4-9B…) | Requiere verificación de identidad. CORS `*`. Base: `https://api.siliconflow.com/v1`. |
| **Alibaba Model Studio (Qwen)** | 1M tokens por modelo durante 90 días (cuenta nueva) | Región Singapur; verificación de identidad. CORS ok. Base: `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`. |
| **OpenRouter** (modelos `:free`, incluye chinos) | Gratis, unas 50 peticiones al día | CORS `*`. |
| **Google Gemini** | Nivel gratis | CORS ok. Endpoint compatible con OpenAI: `generativelanguage.googleapis.com/v1beta/openai/`. En el nivel gratis Google usa el contenido para mejorar sus productos: avisarlo. |
| **Groq**, **Cerebras**, **Mistral** | Niveles gratis | CORS ok. |
| **DeepSeek** (China) | Muy barato, no gratis | CORS ok. |
| **Anthropic Claude** | De pago; el de mejor calidad | Usar el SDK oficial `@anthropic-ai/sdk` con `dangerouslyAllowBrowser: true` (la clave es del usuario y se usa en su navegador). Modelo por defecto `claude-opus-5-5`, con selector para `claude-sonnet-5-5` y `claude-haiku-5-5`. Thinking adaptativo (no enviar `budget_tokens` ni desactivar thinking en Opus 5.5) y `output_config.effort` ajustable. Para JSON, `output_config.format` (salidas estructuradas); `tool_choice` forzado no está permitido. Revisar `stop_reason == "refusal"` y activar el fallback del servidor (`fallbacks: "default"` con la beta `server-side-fallback-2026-07-01`). Detalles en la skill `claude-api`. |
| **Ollama / LM Studio local** | Gratis y privado | `http://localhost:11434/v1`; hay que explicar cómo poner `OLLAMA_ORIGINS`. |

**Reglas de la IA:**

- **Interfaz común:** `chat({ system, messages, schema?, signal, onToken })`, con streaming cuando el proveedor lo soporte. Adaptadores: `anthropic` (SDK oficial), `openaiCompatible` (todos los demás, con `fetch`) y `workersAi` (nuestro endpoint).
- **La clave:**
  - por defecto vive **solo en memoria**;
  - "Recordar en este navegador" la cifra con AES-GCM usando una `CryptoKey` no extraíble guardada en IndexedDB;
  - botón para borrarla;
  - nunca se registra en logs ni se envía a nada que no sea el proveedor elegido o nuestro relé. Si el relé interviene, la interfaz lo dice.
- **Asistente para elegir proveedor:** tarjetas con costo, país, si necesita tarjeta y un enlace directo a la página de claves. **GLM-4.7-Flash va primero**, con "Probar sin clave" al lado.
- **Las 6 tareas de la IA**, todas con salida validada contra un esquema y sin acceso directo a la placa:
  1. **Analizar repo:** tipo de proyecto, entorno según el chip, archivos de entrada, configuraciones requeridas (nombre, descripción, si es secreta, valor por defecto), uso de pines y advertencias. Con eso se arma el formulario.
  2. **Adaptar pines:** propuesta de cambios con diff, que se valida contra `lib/pins` (pines de arranque, de flash/PSRAM, solo-entrada, USB y conflicto ADC2/Wi-Fi).
  3. **Describe y sube:** genera MicroPython, el usuario lo revisa, se sube, se ejecuta y se lee la consola; si hay un traceback, la IA propone una corrección (máximo 3 vueltas, cada una con confirmación).
  4. **Explicar errores** del monitor: Guru Meditation, brownout, reinicios en bucle, errores de MicroPython.
  5. **Convertir un sketch Arduino sencillo a MicroPython** (experimental).
  6. **Reconocer la placa por foto**, con un modelo de visión (GLM-4.6V-Flash, Claude o Gemini): sugiere el modelo y la serigrafía de pines, y siempre muestra el nivel de confianza.
- **Contra la inyección de prompts:**
  - el contenido del repo va delimitado como datos y el *system prompt* indica que nunca son instrucciones;
  - la respuesta solo puede *proponer*;
  - diff y confirmación siempre;
  - las validaciones deterministas tienen la última palabra.
- **Secretos:** las contraseñas Wi-Fi y los tokens **nunca se envían a la IA**. Se usan marcadores (`{{WIFI_PASSWORD}}`) que se sustituyen localmente justo antes de subir.

**Base de pines** (`lib/pins/`): una tabla por chip (ESP32, S2, S3, C3, C6, H2, C5, P4) con:

- pines de arranque (*strapping*);
- pines de flash/PSRAM que no se deben usar;
- pines solo de entrada;
- USB D+/D−;
- ADC1/ADC2 y táctiles;
- pines por defecto de I2C/SPI/UART;
- LEDs típicos de placas conocidas.

Fuente: hojas de datos de Espressif. Lo que no se pueda verificar va con `VERIFY`.

### 4.4 Multiplaca, aula y crecimiento (agente E)

- **Varias placas a la vez desde el navegador** (no encontramos ninguna herramienta web que lo haga):
  - una tarjeta por placa con miniatura de su escena 3D, o el SVG si hay muchas;
  - "Grabar todas" con concurrencia configurable;
  - el resultado de cada una;
  - reintentar solo las que fallaron.
- **Recetas `.flashnode.json`:**
  - esquema versionado: firmware (id del catálogo, URL + SHA-256 o asset de release + SHA-256), archivos a subir, ¿pedir Wi-Fi?, ¿prueba después? y chips permitidos;
  - editor visual de recetas;
  - una receta abierta desde un link es **no confiable**: se muestra el resumen completo, se exigen los hashes y no se ejecuta sola.
- **Links para compartir:**
  - `#/r/<base64url>` (receta en el link) o `?recipe=<url>`;
  - QR generado en el navegador (biblioteca pequeña empaquetada o codificador propio, sin servicios externos).
- **Insignia "Flashear con FlashNode"** para el README de cualquier repo:
  - link `/?repo=usuario/proyecto` y generador de markdown/HTML;
  - `public/badge.svg` en los dos temas.
- **Historial por MAC** (IndexedDB): fecha, firmware, hash, resultado de la prueba y notas. Búsqueda, exportación CSV/JSON y borrado.
- **Etiquetas imprimibles** con QR (CSS de impresión): MAC, chip, firmware y fecha.
- **Modo aula:**
  - el profesor carga una receta y los alumnos conectan sus placas;
  - un panel muestra el avance de todas;
  - reporte final CSV.
- **Restaurar respaldo:** elegir un `.bin` de respaldo, validar que la MAC y el tamaño coinciden y grabarlo en `0x0`.

### 4.5 Página de inicio y guías (agente A, al final)

- La primera visita muestra la escena 3D con una frase clara sobre qué hace FlashNode y 3 caminos: **Instalar MicroPython**, **Grabar mi firmware** y **Subir un repo con IA**.
- Guías cortas en español dentro de la app ("¿Mi placa no aparece?", "¿Qué es el modo BOOT?") y `<meta>` SEO en español e inglés.

## 5. Cloudflare (agente D para Functions; Opus publica)

- **Proyecto de Pages `flashnode`**, salida `dist`, Functions en `web/functions/`.
- **`api/proxy?url=…`:**
  - solo acepta `github.com/<owner>/<repo>/releases/download/...`, `codeload.github.com/<owner>/<repo>/zip/...`, `<user>.github.io/...`, `micropython.org/pi/v2/...` y `micropython.org/resources/firmware/...`;
  - sigue redirecciones solo hacia `release-assets.githubusercontent.com`, `objects.githubusercontent.com`, `github.com` y `codeload.github.com`;
  - tamaño máximo de 32 MB;
  - guarda en `caches.default` y responde con `Access-Control-Allow-Origin` solo para nuestro origen.
- **`api/ai/relay`:**
  - lista blanca de hosts (`api.z.ai` y los que fallen en CORS);
  - solo POST, cuerpo máximo de 1 MB, solo desde nuestro origen;
  - reenvía `Authorization` sin guardarla ni registrarla y transmite la respuesta en streaming.
- **`api/ai/free`:**
  - binding `AI` de Workers AI con `@cf/zai-org/glm-4.7-flash` (texto) y `@cf/qwen/qwen3.8-27b` (visión), ambos sin el requisito del plan de pago;
  - límite por IP (mejor esfuerzo con Cache API) y mensajes claros cuando se acabe el cupo diario.
  - En el plan gratuito Cloudflare corta al llegar al cupo, **así que no puede generar cobros**.
- `wrangler.toml` con `[ai] binding = "AI"` y la `compatibility_date` actual.
- Pruebas de las Functions con Vitest, simulando `fetch` y el binding.

## 6. Escritorio (agente F)

Solo en esta ronda: aplicar la **misma identidad visual** a la app PySide6.

- La misma paleta, tipografía (IBM Plex empaquetada, con alternativas del sistema), radios y etiquetas técnicas.
- Una **ilustración isométrica de la placa** en SVG, con sombreado de profundidad y la etiqueta del chip detectado, en el estado vacío y en la cabecera.
- Iconos coherentes con los de la web.
- Las pruebas existentes deben seguir pasando (las de contraste de `theme.py` incluidas).

## 7. Seguridad

1. **CSP estricta** como hoy, con estas únicas ampliaciones en `connect-src`:
   - `https://api.github.com`, `https://raw.githubusercontent.com` y `https://*.github.io`;
   - los hosts de los proveedores de IA con CORS de la tabla 4.3;
   - `http://localhost:*` y `http://127.0.0.1:*` (Ollama / LM Studio).
   - `img-src` añade `blob:`.
   - No se permiten URLs arbitrarias: un "endpoint personalizado" en la web solo puede ser localhost.
2. **Todo lo externo es no confiable:** repos, recetas, manifiestos, respuestas de IA y archivos. Se valida con esquemas, se muestra y se confirma.
3. **Nada se graba sin pasar por** `lib/image.ts` / `lib/flasherArgs.ts` (chip, solapes y tamaño) y sin hash cuando la fuente es remota.
4. **Las Functions** no son un proxy abierto: lista blanca, límite de tamaño, solo nuestro origen y sin registrar cuerpos ni claves.
5. **Pruebas de seguridad:** que la CSP no tenga `unsafe-*`, que el relé rechace hosts fuera de la lista, que el proxy rechace URLs no permitidas, y que los secretos no aparezcan en lo que se envía a la IA.

## 8. Criterios de aceptación

- Con la placa simulada en el navegador:
  - detectar, grabar MicroPython y un `.bin` propio, cancelar y ver errores claros;
  - la escena 3D cambia de estado sin errores en consola ni violaciones de CSP.
- `npm test`, `npm run typecheck` (incluido `svelte-check`) y `npm run build:offline` en verde; las pruebas de escritorio en verde.
- A 360 px y 1440 px de ancho no hay desbordes; los temas claro y oscuro pasan AA.
- La carga inicial de JS **sin Three.js** debe ser menor de 250 KB gzip, y Three.js debe cargarse de forma diferida.
- Ninguna clave aparece en el almacenamiento local sin que el usuario elija "Recordar".

## 9. Reparto de trabajo

| Agente | Fase | Archivos propios |
|---|---|---|
| **A: Shell, diseño y paridad** | 1 | `web/src/app/**`, `design/**`, `state/**`, `panels/{Flash,Monitor,Settings}.svelte`, `panels/index.ts`, stubs de las demás pestañas, `lib/session/**`, `i18n/core.ts`, `index.html`, `vite.config.ts`, `package.json`, `public/_headers` (CSP de la sección 7), migración de `src/ui/**` |
| **B: Escena 3D** | 1 (en paralelo con A) | `web/src/three/**` y una página de demo solo para desarrollo |
| **F: Escritorio** | 1 (en paralelo) | `app/ui/**` y `tests/test_ui_*.py` |
| **C: MicroPython y pruebas de placa** | 2 | `web/src/lib/mpy/**`, `panels/{Files,Test}.svelte`, `i18n/mpy.ts`, el detector de flash falsa en `lib/flashcheck/**` |
| **D: Repo, IA y Functions** | 2 | `web/src/lib/{ai,repo,pins}/**`, `panels/Project.svelte`, `panels/settings/Ai*.svelte`, `i18n/ai.ts`, `web/functions/**`, `wrangler.toml` |
| **E: Multiplaca, aula y crecimiento** | 2 | `web/src/lib/fleet/**`, `panels/{Classroom,History}.svelte`, `i18n/fleet.ts`, `public/badge*.svg` |

La fase 2 empieza cuando Opus aprueba la fase 1.
