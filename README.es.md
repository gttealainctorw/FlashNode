<div align="center">

<a href="https://flashnode.pages.dev/?lang=es">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.es.webp">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.es.webp">
    <img alt="FlashNode: graba placas ESP32 desde el navegador" src="docs/assets/banner-dark.es.webp" width="100%">
  </picture>
</a>

<p>
  <a href="https://flashnode.pages.dev/?lang=es"><b>Abrir la app web</b></a>
  &nbsp;·&nbsp;
  <a href="https://flashnode.pages.dev/?demo=esp32s3&lang=es">Probar sin placa</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/gttealainctorw/FlashNode/releases/latest">Descargar para Windows</a>
  &nbsp;·&nbsp;
  <a href="web/DEPLOY.md">Publicar tu copia</a>
  &nbsp;·&nbsp;
  <a href="RELEASE_NOTES.md">Novedades</a>
</p>

<p>
  <a href="https://flashnode.pages.dev/?lang=es"><img alt="App web" src="https://img.shields.io/website?url=https%3A%2F%2Fflashnode.pages.dev&label=app%20web&up_message=en%20l%C3%ADnea&up_color=3DDC97&down_message=ca%C3%ADda&down_color=FF5A4F&style=flat-square&labelColor=171C22"></a>
  <a href="https://github.com/gttealainctorw/FlashNode/releases/latest"><img alt="Última versión" src="https://img.shields.io/github/v/release/gttealainctorw/FlashNode?label=versi%C3%B3n&color=FFB020&style=flat-square&labelColor=171C22"></a>
  <a href="https://github.com/gttealainctorw/FlashNode/releases"><img alt="Descargas" src="https://img.shields.io/github/downloads/gttealainctorw/FlashNode/total?label=descargas&color=FFB020&style=flat-square&labelColor=171C22"></a>
  <a href="LICENSE.txt"><img alt="Licencia MIT" src="https://img.shields.io/github/license/gttealainctorw/FlashNode?label=licencia&color=5AB0FF&style=flat-square&labelColor=171C22"></a>
  <img alt="Funciona en Chrome, Edge, Opera y Windows" src="https://img.shields.io/badge/funciona%20en-Chrome%20%C2%B7%20Edge%20%C2%B7%20Opera%20%C2%B7%20Windows-9AA4AE?style=flat-square&labelColor=171C22">
</p>

[English](README.md) · **Español**

</div>

**FlashNode** es un grabador de ESP32 de código abierto que funciona en el navegador. Conectas la placa, eliges
MicroPython, tu propio firmware o un repositorio de GitHub, y FlashNode identifica el chip, comprueba que la imagen sea
para esa placa y luego borra, escribe, verifica y reinicia. Sin Python, sin esptool y sin buscar programas: funciona en
**[flashnode.pages.dev](https://flashnode.pages.dev/?lang=es)** con Web Serial y esptool-js, y también hay app para
Windows.

<div align="center">
  <img src="docs/assets/demo.es.gif" alt="FlashNode Web grabando MicroPython en una ESP32-S3: progreso, velocidad y verificación, y la placa queda lista" width="100%">
  <br>
  <sub>Grabación real de la app web en modo demostración, al doble de velocidad. La placa 3D muestra el chip, la memoria y el USB detectados.</sub>
</div>

> [!TIP]
> **¿No tienes una placa a la mano?** Abre
> [flashnode.pages.dev/?demo=esp32s3](https://flashnode.pages.dev/?demo=esp32s3&lang=es). El modo demostración simula
> una ESP32-S3 con una consola de MicroPython que responde, así que puedes probar la detección, la grabación, los
> archivos, las pruebas y el aula sin riesgo. No se escribe nada en hardware real.

## Contenido

[Lo principal](#lo-principal) · [Recorrido](#recorrido) · [Web o Windows](#web-o-windows) · [Asistente de IA](#asistente-de-ia-opcional) ·
[Seguridad](#seguridad-y-privacidad) · [Placas](#placas-compatibles) · [Descarga](#descarga-e-instalación) ·
[Cómo funciona](#cómo-funciona) · [Compilar](#compilar-desde-el-código) · [Contribuir](#contribuir) · [Limitaciones](#limitaciones-conocidas)

## Lo principal

<table>
  <tr>
    <td width="33%" valign="top">
      <b>No se escribe nada sin verificar</b><br>
      Las imágenes de MicroPython tienen su SHA-256 fijado. Tu propia imagen debe nombrar en su cabecera el chip
      detectado, caber en la flash y no superponerse. Cada archivo se vuelve a comprobar justo antes de escribir.
    </td>
    <td width="33%" valign="top">
      <b>De un link de GitHub a la placa funcionando</b><br>
      Pega un repositorio, un ZIP, una carpeta o código. FlashNode encuentra el archivo o proyecto correcto para tu
      chip, revisa los pines y lo graba o lo sube.
    </td>
    <td width="33%" valign="top">
      <b>Errores explicados con palabras simples</b><br>
      Unos 40 errores conocidos del puerto serie (caída de voltaje, reinicios en bucle, watchdog, módulo que falta…)
      se diagnostican en tu navegador, sin IA. Un asistente opcional va más allá.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Un aula completa a la vez</b><br>
      Varias placas en paralelo, una receta para compartir con link y código QR, etiquetas, notas e historial de
      grabación por dirección MAC.
    </td>
    <td valign="top">
      <b>Más que un grabador</b><br>
      Monitor serie y REPL, administrador de archivos, paquetes <code>mip</code>, configuración de Wi-Fi e Improv, y una
      prueba de la placa con certificado imprimible y detección de flash falsa.
    </td>
    <td valign="top">
      <b>Privado desde el diseño</b><br>
      Todo corre en tu computadora. Content-Security-Policy estricta, sin scripts de terceros ni cookies; las visitas
      solo se cuentan de forma anónima en el servidor. Funciona sin conexión una vez cargada, en español e inglés.
    </td>
  </tr>
</table>

## Recorrido

<table>
  <tr>
    <td width="50%" valign="middle">
      <h3>Proyecto: del repositorio a la placa</h3>
      <p>Pega un link de GitHub, un ZIP o una carpeta. FlashNode reconoce binarios de releases, manifiestos de ESP Web
      Tools, carpetas de build y proyectos de MicroPython, CircuitPython, Arduino, PlatformIO y ESP-IDF, elige el
      archivo para el chip conectado y lo verifica antes de pasarlo a la pestaña Grabar.</p>
      <p><sub>En la imagen: la release de Tasmota para una ESP32-S3, con SHA-256 verificado.</sub></p>
    </td>
    <td width="50%"><img src="docs/assets/project.es.webp" alt="Pestaña Proyecto: tasmota32s3.factory.bin elegido para una ESP32-S3, SHA-256 verificado y validación correcta" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/ai.es.webp" alt="Pestaña Monitor: diagnóstico local de un módulo que falta y explicación de la IA con causas y pasos" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Monitor: una consola que se explica sola</h3>
      <p>El REPL se abre justo después de grabar. Cuando algo falla, el diagnóstico local dice qué pasó y qué probar,
      sin IA y sin red. Si quieres más, un clic se lo pregunta al asistente, y su respuesta dice qué modelo contestó y
      con cuánta confianza.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <h3>Archivos, paquetes y Wi-Fi</h3>
      <p>Explora, edita, ejecuta, sube y descarga archivos de una placa con MicroPython por el REPL. Instala paquetes con
      <code>mip</code> y configura el Wi-Fi o Improv sin escribir una línea de código.</p>
    </td>
    <td width="50%"><img src="docs/assets/files.es.webp" alt="Pestaña Archivos: datos de la conexión con MicroPython y los archivos de la placa" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/test.es.webp" alt="Pestaña Prueba: pines de I2C, pin y tipo de LED, búsqueda de redes Wi-Fi y Bluetooth" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Prueba de la placa</h3>
      <p>Revisa el chip, la memoria, el Wi-Fi, el Bluetooth, el I2C y un LED (normal o NeoPixel) con los pines habituales
      de tu placa, detecta flash falsificada y termina con un certificado imprimible con código QR.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <h3>Aula</h3>
      <p>Prepara un lote de placas para un taller: varias a la vez, avance en vivo de cada una, reintenta las que
      fallaron, comparte la receta con un link o QR, imprime etiquetas y guarda el historial por dirección MAC.</p>
    </td>
    <td width="50%"><img src="docs/assets/classroom.es.webp" alt="Pestaña Aula: cuatro placas, una lista, dos grabando, avance general y tiempo promedio" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/settings.es.webp" alt="Ajustes: tarjetas de proveedores de IA con Z.ai GLM-4.7-Flash, Probar sin clave, SiliconFlow y Qwen de Alibaba" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Tu propia IA, o ninguna</h3>
      <p>La IA es opcional y nada depende de ella. Elige un proveedor, empezando por Z.ai GLM-4.7-Flash porque su clave
      es gratis, o <i>Probar sin clave</i>. Si la desactivas, nada sale de tu navegador.</p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/landing-dark.es.webp" alt="Pantalla de inicio con el tema oscuro grafito" width="100%"></td>
    <td width="50%"><img src="docs/assets/landing-light.es.webp" alt="Pantalla de inicio con el tema claro de hoja técnica" width="100%"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>Dos temas: <b>grafito</b> y <b>hoja técnica</b>. Atajos de teclado (<kbd>D</kbd> detectar, <kbd>F</kbd> grabar, <kbd>Esc</kbd> detener) y un diseño que se adapta hasta el tamaño de un teléfono.</sub></td>
  </tr>
</table>

<details>
<summary><b>Pantallas pequeñas</b></summary>
<br>
<p align="center"><img src="docs/assets/mobile.es.webp" alt="FlashNode Web en un teléfono: pantalla de inicio y una placa simulada" width="560"></p>
<p align="center"><sub>Para grabar hace falta Web Serial, que tienen Chrome, Edge y Opera de escritorio. En el teléfono puedes recorrer la app en modo demostración.</sub></p>
</details>

## Web o Windows

FlashNode empezó como app de Windows. Desde la 3.0 la versión web hace más cosas, y es la que conviene usar primero.

| | **FlashNode Web** | **FlashNode para Windows** |
|---|---|---|
| Instalación | Ninguna: abres la página (se puede instalar como app) | Instalador, sin permisos de administrador |
| Funciona en | Chrome, Edge u Opera de escritorio (Web Serial) | Windows 10 y 11 de 64 bits |
| MicroPython verificado con SHA-256 | Sí | Sí |
| Tu propio `.bin` o carpeta de build de ESP-IDF / PlatformIO | Sí | Sí |
| Revisión de seguridad: chip, offsets, superposiciones, tamaño de flash | Sí | Sí |
| Respaldar la flash antes | Sí, y restaurarla después | Sí |
| Varias placas | Vista Aula | Hasta tres en paralelo, modo taller |
| Repositorio de GitHub a la placa | Sí | |
| Monitor y REPL, archivos, paquetes `mip`, Wi-Fi | Sí | |
| Prueba de la placa y certificado | Sí | |
| Asistente de IA opcional | Sí | |
| Registros | Historial por MAC | Reporte CSV, exportar el log |
| Sin conexión | Una vez cargada la página | Sí, después de la primera descarga de MicroPython |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/desktop-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/desktop-light.webp">
  <img alt="FlashNode para Windows grabando tres placas: una en curso, una lista y una con error y su motivo" src="docs/assets/desktop-dark.webp" width="100%">
</picture>

## Asistente de IA (opcional)

El asistente analiza proyectos, adapta pines y explica los errores del puerto serie. FlashNode funciona igual sin él.

| Proveedor | Clave | Notas |
|---|---|---|
| **Z.ai GLM-4.7-Flash** (recomendado) | Gratis | GLM-4.7-Flash, GLM-4.5-Flash y GLM-4.6V-Flash (visión), por el relay de FlashNode |
| **Probar sin clave** | Ninguna | Workers AI en el propio servidor de FlashNode; cupo diario compartido entre todos, 40 consultas por IP al día |
| SiliconFlow | Cupo gratis | Modelos pequeños gratis, como Qwen3-8B y GLM-4-9B |
| Alibaba Model Studio (Qwen) | Cupo gratis | 1 M de tokens por modelo durante 90 días con cuenta nueva |
| OpenRouter (modelos `:free`) | Cupo gratis | Unas 50 consultas al día |
| Google Gemini, Groq, Cerebras, Mistral | Nivel gratis | Con límites por minuto o por día |
| DeepSeek, Anthropic Claude | De pago | Pago por uso |
| Ollama, LM Studio | Local | Gratis y privado, corre en tu computadora |

> [!NOTE]
> Las claves se quedan en memoria salvo que marques *Recordar en este dispositivo*; entonces se cifran con AES-GCM
> usando una llave no exportable guardada en IndexedDB. Los secretos de los logs y del código (claves, tokens,
> contraseñas) se ocultan antes de enviar nada, y cada respuesta de la IA se valida y se te muestra antes de aplicarse.

## Seguridad y privacidad

- **No se escribe nada sin verificar.** Las imágenes del catálogo deben coincidir con un SHA-256 fijado (ESP32,
  ESP32-C3) o con el que se registró en su primera descarga (para ESP32-S2/S3, marcado en ámbar hasta fijarlo). Las
  descargas son solo por HTTPS, tienen tamaño máximo, se guardan en un archivo temporal y solo se mueven a su lugar
  después de verificarlas; las imágenes guardadas se vuelven a comprobar antes de cada uso.
- **El firmware propio** debe ser una imagen ESP válida cuya cabecera nombre el chip detectado. Las partes deben estar
  alineadas, no superponerse y caber en la flash de la placa. Una carpeta de build no puede apuntar a archivos fuera de
  ella.
- **La app web** corre por completo en tu navegador con una Content-Security-Policy estricta, no carga nada de terceros
  y nunca acepta una URL de firmware desde la barra de direcciones. Tres pequeñas Pages Functions de Cloudflare hacen
  solo lo que una página estática no puede: traer releases de GitHub y paquetes de MicroPython (CORS), pasar las
  consultas a Z.ai y atender el nivel de IA sin clave.
- **Las visitas se cuentan de forma anónima, en el servidor.** Cada carga de la página suma un registro con el país, el
  sitio de origen, la familia del navegador, si es teléfono o computadora, el idioma del navegador y una etiqueta
  opcional `?ref=`. Para esto no corre ningún script en la página ni se pone ninguna cookie, y nunca se guardan la IP,
  el user agent completo ni la URL de origen completa, así que no se pueden unir dos visitas. Los registros duran tres
  meses (Cloudflare Workers Analytics Engine). Código:
  [`web/functions/_lib/visits.ts`](web/functions/_lib/visits.ts).
- **La app de escritorio** ejecuta esptool en un proceso aparte con una lista de argumentos (sin shell), revisa los
  nombres de puerto contra una lista permitida, limita dónde busca DLL y neutraliza las fórmulas en los reportes CSV.

¿Encontraste una vulnerabilidad? Repórtala en privado por correo (está en [Comentarios y contacto](README.md#feedback-and-contact)
del README en inglés) y no en un issue público.

## Placas compatibles

| Chip | MicroPython del catálogo | Estado |
|---|---|---|
| ESP32 | v1.24.0 `ESP32_GENERIC` en 0x1000 | **Validado físicamente** en 1.0.0 (ESP32-D0WD-V3, CH340) |
| ESP32-S2 | v1.24.0 `ESP32_GENERIC_S2` en 0x1000 | Compatible, sin validar físicamente |
| ESP32-S3 | v1.24.0 `ESP32_GENERIC_S3` en 0x0 | Compatible, sin validar físicamente |
| ESP32-C3 | v1.24.0 `ESP32_GENERIC_C3` en 0x0 | Compatible, sin validar físicamente |

**Tu propio firmware** puede ser para cualquier chip que soporte esptool (ESP32-C2, C5, C6, C61, H2, P4 y más) siempre
que la cabecera de la imagen nombre el chip detectado. La validación física de la 1.0.0 cubrió la detección, el borrado
y la escritura completos, la verificación, el reinicio al REPL, grabar varias veces, un puerto ocupado y la
recuperación después de una escritura interrumpida. Lo demás se probó con pruebas automáticas y placas simuladas, así
que **los resultados con hardware real son muy bienvenidos**.

## Descarga e instalación

| Versión | Cómo obtenerla |
|---|---|
| **Web** | Abre **<https://flashnode.pages.dev>** en Chrome, Edge u Opera de escritorio. No hay nada que instalar. |
| **Windows** | [`FlashNode_Setup_3.2.0.exe`](https://github.com/gttealainctorw/FlashNode/releases/latest) en la última release, con `SHA256SUMS.txt` para verificarlo. |

Comprueba el instalador en PowerShell antes de abrirlo:

```powershell
Get-FileHash .\FlashNode_Setup_3.2.0.exe -Algorithm SHA256
```

<details>
<summary><b>Instalar la app de Windows</b></summary>

1. Descarga `FlashNode_Setup_3.2.0.exe` de la [última release](https://github.com/gttealainctorw/FlashNode/releases/latest).
2. Ábrelo. Por defecto se instala solo para tu usuario, así que **no necesitas permisos de administrador**; un
   administrador puede elegir *Instalar para todos los usuarios*.
3. Sigue el asistente (si quieres, marca *Crear un acceso directo en el escritorio*) y abre **FlashNode** desde el menú
   Inicio.

Requisitos: Windows 10 u 11 de 64 bits y el controlador USB de tu placa (CH340, CP210x, FTDI…; las placas con USB
nativo no necesitan ninguno). Hace falta internet la primera vez que grabas MicroPython en una familia de chips; después
funciona sin conexión, y el firmware propio nunca necesita red. **No** necesitas Python ni esptool.

El instalador no está firmado, así que SmartScreen puede mostrar *"Windows protegió tu PC"* la primera vez: elige *Más
información → Ejecutar de todas formas*. Para actualizar, instala la versión nueva encima; para desinstalar, ve a
*Configuración → Aplicaciones*.

</details>

<details>
<summary><b>Usar la app de Windows</b></summary>

1. Conecta la placa o las placas por USB y abre FlashNode. En menos de dos segundos cada puerto aparece y se identifica;
   **Ready** significa que el chip se puede grabar con el firmware elegido.
2. En el panel **Firmware** elige *MicroPython (official)* o *Custom firmware* (*Choose .bin…* o *Choose build
   folder…*). Con un solo `.bin`, revisa el offset sugerido. Las placas cuyo chip no coincide muestran *Incompatible
   firmware*.
3. Elige las opciones: velocidad de escritura, *Erase flash first*, *Back up current flash first*, *Workshop mode*.
4. Marca las placas (o *Select all*) y pulsa **Flash N devices**; **Stop** cancela.
5. Sigue cada fila: *Connecting → (Backing up) → Erasing → Writing → Done*. La consola guarda la salida de esptool.

Qué esperar: la detección tarda cerca de un segundo por placa (*Port busy* significa que otro programa tiene abierto el
puerto). Escribir la imagen de 1.7 MB del ESP32 tarda unos dos minutos a 115200 baudios y varias veces menos a 460800 o
921600, con vuelta automática a 115200 si falla. Una placa interrumpida a mitad de la escritura se recupera: vuelve a
grabarla.

</details>

## Cómo funciona

```mermaid
flowchart LR
    A["Conectas<br/>la placa"] --> B["Identifica el chip<br/>MAC, flash, PSRAM, USB"]
    B --> C{"Firmware"}
    C -->|MicroPython| D["SHA-256 fijado"]
    C -->|.bin o carpeta de build| E["La cabecera nombra el chip<br/>alineación, superposiciones, tamaño"]
    C -->|Repo de GitHub| F["Archivo para este chip<br/>SHA-256 comprobado"]
    D & E & F --> G["Respaldo opcional"]
    G --> H["Borrar, escribir, verificar<br/>reiniciar en el firmware"]
```

```mermaid
flowchart LR
    BOARD(["Placa ESP32"]) <-->|USB, Web Serial| APP["FlashNode Web<br/>en tu navegador"]
    subgraph PAGES["Cloudflare Pages, mismo origen"]
        FW["Imágenes de MicroPython<br/>y catálogo"]
        PX["/api/proxy<br/>GitHub, micropython-lib"]
        FREE["/api/ai/free<br/>Workers AI, sin clave"]
        RELAY["/api/ai/relay<br/>Z.ai"]
    end
    APP --> FW & PX & FREE & RELAY
    APP -.->|tu clave| EXT["Otros proveedores de IA<br/>Ollama, LM Studio local"]
```

<p>
  <img alt="Svelte 5" src="https://img.shields.io/badge/Svelte_5-FF3E00?style=flat-square&logo=svelte&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="esptool-js" src="https://img.shields.io/badge/esptool--js-E7352C?style=flat-square&logo=espressif&logoColor=white">
  <img alt="Web Serial" src="https://img.shields.io/badge/Web_Serial-171C22?style=flat-square&logo=googlechrome&logoColor=white">
  <img alt="Cloudflare Pages" src="https://img.shields.io/badge/Cloudflare_Pages-F38020?style=flat-square&logo=cloudflarepages&logoColor=white">
  <img alt="Python 3.13" src="https://img.shields.io/badge/Python_3.13-3776AB?style=flat-square&logo=python&logoColor=white">
  <img alt="PySide6" src="https://img.shields.io/badge/PySide6-41CD52?style=flat-square&logo=qt&logoColor=white">
</p>

La app de escritorio nunca usa un Python ni un esptool del sistema. Cada operación corre en un proceso aparte que
ejecuta `app/esptool_helper.py` (desde el código) o `FlashNode.exe --esptool …` (instalada), y que le reporta a la
interfaz el progreso, los datos del chip y los errores ya clasificados. `FlashNode.exe --esptool self-test` revisa una
copia instalada.

<details>
<summary><b>Estructura del repositorio</b></summary>

```
app/                    app de escritorio (Python 3.13, PySide6)
├── main.py             punto de entrada; también atiende el modo --esptool
├── controller.py       interfaz ↔ backend: escaneo, identificación, trabajos, cancelar, modo taller, reportes
├── workers.py          hilos QThread que envuelven las llamadas bloqueantes
├── flasher.py          detect_ports() y flash(): detectar → firmware → respaldo → borrar → escribir
├── esptool_helper.py   proceso aparte que ejecuta esptool y reporta @@PROGRESS / @@CHIP / @@ERROR
├── chips.py            nombres de chip, offsets y builds de MicroPython
├── firmware.py         catálogo de MicroPython, descargas verificadas y caché
├── firmware_image.py   lectura de imágenes ESP y revisión de seguridad del firmware propio
├── firmware_source.py  archivos .bin y carpetas de build de ESP-IDF / PlatformIO (flasher_args.json)
├── report.py           reporte CSV y exportación del log
├── security.py         endurecimiento del proceso (ruta de búsqueda de DLL)
└── ui/                 tokens del tema, iconos, componentes y vistas
web/                    FlashNode Web (Svelte 5, TypeScript, esptool-js), ver web/README.md
├── src/                interfaz, sesiones, firmware, análisis de repos, herramientas de MicroPython, IA
└── functions/          Pages Functions de Cloudflare (/api/proxy, /api/ai/free, /api/ai/relay)
tests/                  pruebas de escritorio, salidas reales de esptool, generadores de imágenes sintéticas
tools/build_release.py  proceso de release (PyInstaller + Inno Setup + sumas de verificación)
```

</details>

## Compilar desde el código

**Web** (Node 22):

```powershell
cd web
npm ci
npm run dev      # servidor de desarrollo
npm test         # 1,309 pruebas unitarias
npm run build    # descarga y verifica las imágenes de MicroPython y construye dist/
```

Cómo publicarla en Cloudflare Pages, paso a paso: [`web/DEPLOY.md`](web/DEPLOY.md). Funciones y arquitectura:
[`web/README.md`](web/README.md).

**Escritorio** (Python 3.13 en Windows; probado con PySide6 6.11, esptool 5.2.0, pyserial 3.5, PyInstaller 6.19 e Inno
Setup 6):

```powershell
git clone https://github.com/gttealainctorw/FlashNode.git
cd FlashNode
py -3.13 -m pip install -r requirements.txt
py -3.13 -m app.main
```

```powershell
py -3.13 -m unittest discover -s tests -t .    # 342 pruebas, sin hardware
py -3.13 -m pip install -r requirements-build.txt
py -3.13 tools\build_release.py                 # dist\FlashNode\ y release\FlashNode_Setup_<versión>.exe
```

La versión sale solo de `version.json`. Ninguna de las dos suites necesita hardware: reproducen salidas reales de
esptool, imágenes sintéticas, servidores falsos y placas simuladas.

<details>
<summary><b>Novedades de la 3.1, la 3.0 y la 2.0</b></summary>

**3.1**
- Pestaña Proyecto: el cuadro de código se vuelve un editor al estilo de VS Code, con explorador, pestañas, resaltado,
  autocompletado, problemas de Python, barra de estado y los atajos de siempre. Un proyecto cargado se puede abrir ahí
  y volver a analizar; la pestaña Archivos usa el mismo editor.

**3.0**
- FlashNode Web rehecha en Svelte 5 y TypeScript, con una placa 3D y los temas grafito y hoja técnica.
- Pestaña Proyecto: de un link de GitHub, ZIP, carpeta o código a una placa funcionando.
- Archivos de MicroPython por el REPL, paquetes `mip`, Wi-Fi e Improv, prueba de la placa con certificado, detección de
  flash falsa.
- Aula: recetas, varias placas a la vez, links y QR para compartir, etiquetas, historial por MAC, restaurar respaldos.
- IA opcional con tu propia clave, con Z.ai GLM-4.7-Flash sugerido primero, más un nivel sin clave.
- App de escritorio renovada: ilustración isométrica de la placa, tipografía IBM Plex, iconos y tema nuevos.

**2.0**
- Firmware propio: un `.bin` con offset sugerido, o una carpeta de build de ESP-IDF / PlatformIO.
- Revisión de seguridad contra imágenes para otro chip, partes superpuestas, partes fuera de la flash y archivos que
  cambiaron después de elegirlos.
- Descargas verificadas, primera FlashNode Web, nueva interfaz de escritorio con temas, respaldo, *Stop*, modo taller y
  reportes CSV.
- Corrección: MicroPython para ESP32-S2 se escribe en 0x1000.

Lista completa: [RELEASE_NOTES.md](RELEASE_NOTES.md).

</details>

## Contribuir

Toda ayuda es bienvenida: reportes de errores e ideas, **pruebas con hardware real** (sobre todo ESP32-S2, S3, C3 y las
funciones nuevas), fijar el SHA-256 de las imágenes de S2/S3, más chips y firmware, documentación, interfaz y
accesibilidad, y pruebas automáticas.

Fork → rama → cambio → correr las pruebas (`npm test` en `web/`, `py -3.13 -m unittest discover -s tests -t .`) → pull
request. Procura que cada pull request haga una sola cosa y cuenta qué probaste y con qué hardware. Ver
[CONTRIBUTING.md](CONTRIBUTING.md).

## Comentarios y contacto

Sugerencias, reportes de errores, resultados con otras placas y propuestas de colaboración son bienvenidos en los
[issues de GitHub](https://github.com/gttealainctorw/FlashNode/issues). El correo de contacto está en el
[README en inglés](README.md#feedback-and-contact).

## Limitaciones conocidas

- Solo el ESP32 (D0WD-V3) se validó físicamente, en la 1.0.0. ESP32-S2, S3, C3 y las funciones de la 2.0 y la 3.0 se
  probaron solo con pruebas automáticas y placas simuladas.
- El nivel de IA sin clave comparte un cupo diario de Workers AI y permite 40 consultas por IP al día; para usarlo
  seguido, agrega tu propia clave gratis.
- El ejecutable y el instalador no están firmados (aviso de SmartScreen la primera vez).
- La app de escritorio solo avisa de las actualizaciones (desde la 3.2.0): al abrirse lee `version.json` en GitHub y
  enlaza a la página de la release; nunca descarga ni instala nada por su cuenta. Pon `FLASHNODE_UPDATE_URL` vacía para
  apagar la comprobación. Las versiones hasta la 3.0.0 no buscan actualizaciones: baja la 3.2.0 a mano una vez.
- La app de escritorio es solo para Windows. FlashNode Web necesita Chrome, Edge u Opera de escritorio (Web Serial);
  Firefox, Safari y los navegadores de teléfono no pueden grabar.

## Licencia

MIT, ver [LICENSE.txt](LICENSE.txt). Las imágenes de MicroPython vienen de micropython.org con su propia licencia MIT.
esptool es GPL-2.0-or-later y se incluye sin modificar; esptool-js es Apache-2.0.

<div align="center">
  <br>
  <a href="https://flashnode.pages.dev/?lang=es"><b>flashnode.pages.dev</b></a>
  <br>
  <sub>Si FlashNode te ahorró tiempo, una estrella ayuda a que otros makers lo encuentren.</sub>
</div>
