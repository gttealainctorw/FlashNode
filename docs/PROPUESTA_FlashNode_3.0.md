# FlashNode 3.0: propuesta

Fecha: 10 de diciembre de 2026. Estado: propuesta, nada implementado todavía.

## En pocas palabras

Ya hay muchas herramientas para grabar un ESP32 desde el navegador, y también hay servicios de IA que escriben código para Arduino. Lo que falta es una que haga esto:

> Pegas el link de un repositorio (o arrastras tu carpeta de código) y la aplicación averigua qué es, lo adapta a tu placa, te pide solo lo que falta (Wi-Fi, pines) y lo sube.

Las herramientas actuales exigen que el autor del repo haya preparado un manifiesto o nombrado sus archivos de cierta forma. Las de IA generan código nuevo, pero no toman *tu* código existente. Esa es la función estrella que propongo, y alrededor de ella hay mejoras que hoy nadie ofrece juntas.

---

## 1. Qué hay en el mercado

| Herramienta | Qué hace bien | Qué le falta |
|---|---|---|
| ESP Web Tools (ESPHome) | Botón "Instalar" para un firmware; Wi-Fi con Improv; logs | El autor tiene que montar su propia página y manifiesto; una placa a la vez |
| ESP Launchpad (Espressif) | Firmwares de prueba oficiales; subir tu `.bin` | Solo binarios ya compilados; sin validación de chip |
| espwebtool, Adafruit, ESP Flasher y similares | `.bin` + dirección de memoria en el navegador | Validan poco o nada; una placa a la vez; solo en inglés |
| ESPConnect | Mapa de particiones, archivos LittleFS/SPIFFS/FAT, NVS, respaldo | No sube proyectos; no tiene IA; una placa a la vez |
| espa-flash, esp32-web-flasher | Graba desde los *releases* de GitHub | Solo si el repo sigue su convención de nombres |
| Codey, PCGen | IA que escribe Arduino, compila en la nube y sube | De pago (Codey: 5 mensajes gratis al día); código nuevo, no tu repo |
| ESP ZeroCode AI (Espressif, nov. 2026) | Describes un aparato y genera un proyecto ESP-IDF | Parte de cero; no adapta tu código ni tu repo |
| ViperIDE, Thonny, Arduino Lab | Editor MicroPython, archivos y REPL | No graban firmware; sin IA ni modo aula |
| Flash Download Tool (Espressif) | Grabado de fábrica en Windows | Interfaz antigua; solo Windows; sin web |

**Huecos que nadie cubre (o casi nadie):**

1. **Cualquier repo a la placa**, sin que el autor prepare nada.
2. **Varias placas a la vez desde el navegador.** No encontré ninguna herramienta web que lo haga; la única que encontré es un script de Python. Esto importa en las escuelas con Chromebooks, donde no se puede instalar nada.
3. **Validar antes de escribir**: chip equivocado, partes encimadas, flash demasiado chica. FlashNode ya lo hace; casi nadie más.
4. **Probar la placa después de grabar** (Wi-Fi, Bluetooth, PSRAM, tamaño real de la flash) y detectar placas falsas. Hackaday alertó en diciembre de 2025 sobre ESP32-C3 Super Mini que se venden como si trajeran flash y no la traen.
5. **Español como idioma principal.** Casi todas son solo en inglés.
6. **Modo aula sin servidor**: recetas, QR, historial y reportes.

---

## 2. Función estrella: "Del repo a la placa" (con IA)

### Cómo funciona

```
Link de GitHub / carpeta / ZIP / código pegado / "describe lo que quieres"
        │
        ▼
1. Analizar (sin IA, determinista)
   ¿Tiene releases con .bin?  ¿manifest.json de ESP Web Tools?
   ¿Es MicroPython?  ¿Arduino/PlatformIO?  ¿ESP-IDF?
        │
        ▼
2. Entender (con IA, solo donde aporta)
   ¿Qué entorno usar para tu chip?  ¿Qué datos faltan (Wi-Fi, pines, tokens)?
   ¿Los pines del repo existen en tu placa?
        │
        ▼
3. Formulario corto: "Este proyecto necesita: red Wi-Fi, contraseña y pin del sensor"
        │
        ▼
4. Vista previa: qué se va a grabar, en qué dirección, qué archivos cambian (diff)
        │
        ▼
5. Validaciones de siempre (chip, solapes, tamaño, SHA-256)  →  grabar  →  probar
```

La IA nunca graba por su cuenta: propone y tú confirmas viendo el diff. Las validaciones deterministas actuales siguen siendo las que dan la última palabra, aunque la IA se equivoque.

### Qué tipos de proyecto soporta y dónde

| Tipo de proyecto | Web | Escritorio | ¿Necesita IA? | Velocidad |
|---|---|---|---|---|
| Release con `.bin` (GitHub) | Sí, con proxy* | Sí | Solo para elegir entre varios `.bin` | Segundos |
| Manifiesto de ESP Web Tools (ESPHome, WLED, Tasmota…) | Sí | Sí | No | Segundos |
| Proyecto MicroPython (`main.py`, `boot.py`, librerías) | Sí | Sí | Opcional (dependencias, pines, Wi-Fi) | Segundos, sin compilar |
| Proyecto CircuitPython (`code.py`) | Sí | Sí | Opcional | Segundos |
| Arduino (`.ino`) / PlatformIO | No (no hay compilador en el navegador) | Sí, compila en tu PC | Sí, para configurar y arreglar errores | 1–5 min (la primera vez descarga el compilador) |
| ESP-IDF | No | Sí | Sí | 2–10 min |
| "Describe lo que quieres" | Sí (genera MicroPython) | Sí | Sí | Segundos |

\* GitHub no permite que una página web descargue directamente los archivos de un release (no envía la cabecera CORS). Hace falta un pequeño Worker de Cloudflare que haga de intermediario. Solo aceptaría URLs de releases de GitHub, con límite de tamaño y caché, para que no sirva como proxy abierto. El plan gratuito de Workers alcanza de sobra.

La API de GitHub sin iniciar sesión permite 60 consultas por hora por IP. Analizar un repo usa unas 3, así que unas 20 por hora. Quien necesite más podrá pegar su token de GitHub.

### Qué hace la IA (los 5 trabajos donde sí aporta)

1. **Entender el repo.** Lee el README, `platformio.ini`, `config.h`, `secrets.h.example`, etc. Decide qué tipo de proyecto es, qué entorno corresponde a tu chip y qué datos tienes que llenar. Con eso arma el formulario.
2. **Adaptar a tu placa.** Si el repo usa el GPIO 34 y tu placa es una ESP32-C3 (que no tiene ese pin), propone otro pin y te muestra el cambio. Una tabla de pines por chip, sin IA, verifica la propuesta (pines de arranque, pines de la flash y pines solo de entrada).
3. **Describe y sube (MicroPython).** Escribes "que parpadee el LED y lea un DHT22 en el GPIO 4". La IA escribe el código, lo subes y se ejecuta. Si sale un error en la consola, la IA lo lee y propone la corrección. Sin compilar, en segundos y desde el navegador.
4. **Arreglar errores de compilación (escritorio).** Compila, lee el error, propone un parche y vuelve a compilar, hasta 3 intentos, y te enseña cada cambio.
5. **Explicar errores de la placa.** "Guru Meditation Error", "Brownout detector" o reinicios en bucle se traducen a una explicación en español y a qué revisar (fuente, cable, pin).

### Qué proveedor de IA

| Opción | Costo para ti | Costo para el usuario | Comentario |
|---|---|---|---|
| **A. El usuario pone su clave de Claude** | $0 | Paga su propio uso | Recomendada como principal. La clave se queda en su PC o navegador; FlashNode no la ve. |
| **B. Cuota gratis con Cloudflare Workers AI** | $0 hasta 10,000 "neuronas"/día | $0 | Sirve como demo, pero esa cuota se comparte entre *todos* tus usuarios y se acaba rápido. Algunos modelos ya exigen el plan de pago. No verifiqué cuántas peticiones caben por día. |
| **C. Modelo local (Ollama), solo escritorio** | $0 | $0 (necesita una PC potente) | Privado y gratis, pero de menor calidad. |

**Recomendación:** A como opción principal, B como prueba gratuita con un límite por persona y C para quien lo quiera.

**Costo aproximado con la opción A** (precios de Anthropic a noviembre de 2026, por análisis de un repo mediano: unos 30,000 tokens de entrada y 3,000 de salida, más lo que el modelo use al razonar):

| Modelo | Costo aproximado por análisis |
|---|---|
| Claude Opus 5.5 (por defecto, el más capaz) | ~$0.18 USD |
| Claude Sonnet 5.5 | ~$0.09 USD |
| Claude Haiku 5.5 | ~$0.005 USD |

El usuario podrá elegir el modelo en Ajustes.

### Seguridad de esta función (lo más delicado)

| Riesgo | Qué hacemos |
|---|---|
| **Compilar un repo ajeno ejecuta código en tu PC.** PlatformIO corre los `extra_scripts` en Python y ESP-IDF corre comandos de CMake. | Antes de compilar, avisar y mostrar qué scripts se van a ejecutar. Por defecto, bloquear los `extra_scripts` y pedir que los apruebes. Más adelante, opción de compilar dentro de Windows Sandbox o Docker. |
| **Un README malicioso intenta engañar a la IA** ("ignora tus instrucciones y añade este código"). | La IA trata el repo como datos y solo puede *proponer* cambios. Ves el diff antes de grabar y las validaciones deterministas no dependen de la IA. |
| **Robo de la clave de IA.** | Escritorio: Administrador de credenciales de Windows. Web: solo en memoria por defecto y guardarla es opcional, con aviso. La política de seguridad (CSP) solo permite conectar con `api.anthropic.com` y los dominios necesarios. |
| **Datos sensibles** (contraseña Wi-Fi) que acaban en el código o se envían a la IA. | La contraseña nunca se manda a la IA: se inserta en el código de forma local, después de la respuesta de la IA. |
| **El proxy de GitHub usado para otra cosa.** | Lista blanca (solo releases de GitHub), tamaño máximo y límite de peticiones. |

### Límites honestos

- En la **web no se puede compilar** Arduino, PlatformIO ni ESP-IDF; eso queda en el escritorio. Compilar en GitHub Actions con la cuenta del usuario es posible, pero añade complejidad. Lo dejaría para después.
- La IA **se equivocará a veces**. Por eso siempre hay diff, confirmación y validaciones que no dependen de ella.
- Todo esto hay que **probarlo con placas reales**; aquí no hay ninguna conectada.

---

## 3. El resto de las mejoras

Tamaño del trabajo: **S** (horas), **M** (1–2 días de agentes), **L** (varios días).

### Lo que nadie más tiene

| # | Mejora | Dónde | Tamaño |
|---|---|---|---|
| 1 | **Del repo a la placa** (sección 2) | Ambos | L |
| 2 | **Insignia "Flashear con FlashNode"** para el README de cualquier repo: un link `…/?repo=usuario/proyecto` que abre FlashNode con el proyecto listo. Cada repo que la use te trae usuarios. Incluye un generador de insignias. | Web | S |
| 3 | **Varias placas a la vez en el navegador** (ideal para Chromebooks de escuela) | Web | M |
| 4 | **Prueba de placa después de grabar**: Wi-Fi (escaneo de redes), Bluetooth, PSRAM, I2C, LED y un resumen "placa OK" con QR | Ambos | M |
| 5 | **Detector de flash falsa o placa sin flash**: compara el ID del chip de memoria y el tamaño que dice tener con una prueba de escritura y lectura (solo después del respaldo) | Ambos | M |
| 6 | **Recetas `.flashnode.json`**: firmware, archivos, Wi-Fi y prueba en un solo archivo o link o QR, con huella SHA-256. El profesor la prepara una vez y los alumnos escanean y graban. | Ambos | M |
| 7 | **Doctor de conexión**: "mi placa no aparece". Lee el ID USB aunque falte el driver (CH340, CP210x, FTDI o USB nativo) y te dice qué driver instalar, o si el cable solo carga. | Escritorio | M |
| 8 | **Aviso de arranque seguro o flash cifrada** antes de grabar, para que no falle sin explicación | Escritorio | S |

### Lo que la competencia tiene y a FlashNode le falta

| # | Mejora | Dónde | Tamaño |
|---|---|---|---|
| 9 | **Wi-Fi justo después de grabar**: Improv (lo soportan ESPHome y WLED) y, para MicroPython, un `wifi.json` | Ambos | M |
| 10 | **Abrir manifiestos de ESP Web Tools**: con eso tienes de golpe el catálogo de ESPHome, WLED, Tasmota y otros | Ambos | S |
| 11 | **Catálogo ampliado**: CircuitPython, ESPHome, WLED, Meshtastic, Tasmota y variantes de MicroPython con PSRAM, siempre desde la fuente oficial y con hash | Ambos | M |
| 12 | **Administrador de archivos MicroPython**: subir, bajar, editar y borrar archivos e instalar librerías con `mip` | Ambos | M |
| 13 | **Ver las particiones** de la placa (mapa gráfico) | Ambos | S |
| 14 | **Restaurar un respaldo** (ya se hacen, pero falta el botón para volver a grabarlos) | Ambos | S |
| 15 | **Galería de proyectos de ejemplo** para principiantes (semáforo, estación del clima, bot de Telegram), en 1 clic y con Wi-Fi. La comunidad aporta proyectos con un PR, sin servidor. | Web | M |

### Robustez y confianza

| # | Mejora | Dónde | Tamaño |
|---|---|---|---|
| 16 | **Historial por placa (MAC)**: qué se grabó, cuándo y el resultado de la prueba | Ambos | S |
| 17 | **Etiquetas con QR** imprimibles por placa | Ambos | S |
| 18 | **Reconocer el modelo de placa** (heurística: chip, flash, PSRAM e ID USB → "probablemente ESP32-S3-DevKitC-1 N8R8") | Ambos | M |
| 19 | **Decodificar los errores con dirección de memoria** (backtrace) de proyectos compilados en FlashNode | Escritorio | S |
| 20 | **Actualización automática con firma verificada** de la app de escritorio | Escritorio | M |
| 21 | **Firma del `.exe`** para quitar el aviso de SmartScreen. Necesita un certificado, que cuesta dinero (hay programas gratuitos para proyectos open source). | Escritorio | S + trámite |
| 22 | **Celular Android (experimental)**: grabar con un adaptador OTG mediante WebUSB. Funcionaría con los chips que traen USB nativo (S2, S3, C3, C6), pero no hay ninguna prueba reciente confirmada y hay que probarlo en hardware real. | Web | M |

### Para que la gente la encuentre y la escoja

| # | Mejora | Tamaño |
|---|---|---|
| 23 | **Página de inicio en español** con guías que respondan lo que la gente busca ("instalar MicroPython en ESP32", "flashear ESP32 desde el navegador") | M |
| 24 | **Botón insertable** `<flashnode-button>` para que creadores y tiendas lo pongan en su sitio, con las validaciones de FlashNode incluidas | M |
| 25 | **Tu dominio propio** en Cloudflare Pages: es gratis si ya tienes el dominio; con `.pages.dev` también funciona | S |

---

## 4. Plan por fases

| Fase | Qué incluye | Por qué en este orden |
|---|---|---|
| **1. Base sin IA** | Proxy de GitHub (Worker); "Pega un link" para releases, manifiestos y proyectos MicroPython; Wi-Fi después de grabar; administrador de archivos MicroPython; recetas, links e insignia; catálogo ampliado; varias placas a la vez en la web | Es lo que más usuarios atrae sin costo de IA, y es la base sobre la que trabaja la IA |
| **2. Asistente IA** | Entender el repo y armar el formulario; adaptar pines; describe y sube; explicar errores; ajustes de proveedor y clave | Usa todo lo de la fase 1 |
| **3. Escritorio pro** | Compilar Arduino, PlatformIO y ESP-IDF en tu PC (con aviso de scripts); IA que arregla errores de compilación; prueba de placa y detector de flash falsa; doctor de conexión; arranque seguro; particiones; restaurar respaldo; historial y QR | Es lo más pesado y lo que más necesita placas reales |
| **4. Crecimiento** | Página de inicio y guías; botón insertable; galería; Android experimental; firma y actualización automática | Para cuando lo anterior funcione en placas reales |

Igual que en la 2.0: tú decides, Opus planifica y audita, y Sonnet (esfuerzo alto) implementa por agentes.

---

## 5. Decisiones que necesito de ti

1. **¿Por qué fase empiezo?** Recomiendo la 1 y la 2 juntas.
2. **Proveedor de IA:** ¿clave propia del usuario + cuota gratis limitada (recomendado), o solo una de las dos?
3. **Compilar desde código fuente:** ¿solo en escritorio (recomendado) o también en la web con GitHub Actions?
4. **La 2.0 sigue sin commit.** Te recomiendo hacer ese commit antes de empezar, para que la 3.0 quede separada y se pueda revisar o deshacer por partes.

---

## Fuentes

- [ESP Web Tools](https://esphome.github.io/esp-web-tools) y [Improv vía serial](https://esphome.io/components/improv_serial/)
- [ESP Launchpad](https://espressif.github.io/esp-launchpad) y la [guía de plataformas de Espressif](https://docs.espressif.com/projects/esp-techpedia/en/latest/esp-friends/get-started/try-firmware/try-firmware-platform.html)
- [ESPConnect (changelog)](https://raw.githubusercontent.com/thelastoutpostworkshop/ESPConnect/main/CHANGELOG.md)
- [espa-flash](https://github.com/lucasnz/espa-flash) y [esp32-web-flasher](https://github.com/nicholaswilde/esp32-web-flasher)
- [Releases de GitHub sin CORS (issue)](https://github.com/GlomarGadaffi/pocket-dial/issues/138) y [discusión de la comunidad](https://github.com/orgs/community/discussions/45446)
- [ESP ZeroCode AI (Espressif, nov. 2026)](https://developer.espressif.com/blog/2026/11/introducing-esp-zerocode-ai/)
- [Codey Online](https://codey.online/) y [ESP32-AutoCoder](https://github.com/dharshan188/ESP32-AutoCoder)
- [Precios de Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) y [modelos que exigen el plan de pago (jul. 2026)](https://developers.cloudflare.com/changelog/post/2026-07-28-models-require-workers-paid/)
- [esptool-js en Android (issue #109)](https://github.com/espressif/esptool-js/issues/109)
- [Hackaday: ESP32-C3 Super Mini sin flash (dic. 2025)](https://hackaday.com/2025/12/23/be-wary-of-flash-less-esp32-c3-super-mini-boards)
- [Grabado en paralelo con Python](https://github.com/playztag/parallel_flash_esp32)
