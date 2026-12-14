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
  <a href="https://youtu.be/oZS0Ac0IGLY">Ver el video</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/gttealainctorw/FlashNode/releases/latest">Descargar para Windows</a>
  &nbsp;·&nbsp;
  <a href="web/README.md">Documentación</a>
  &nbsp;·&nbsp;
  <a href="RELEASE_NOTES.md">Notas de versión</a>
</p>

<p>
  <a href="https://flashnode.pages.dev/?lang=es"><img alt="App web" src="https://img.shields.io/website?url=https%3A%2F%2Fflashnode.pages.dev&label=app%20web&up_message=en%20l%C3%ADnea&up_color=DCBB72&down_color=FF7B72&down_message=ca%C3%ADda&style=flat-square&labelColor=1D2227"></a>
  <a href="https://github.com/gttealainctorw/FlashNode/releases/latest"><img alt="Última versión" src="https://img.shields.io/github/v/release/gttealainctorw/FlashNode?label=versi%C3%B3n&color=FF6A2A&style=flat-square&labelColor=1D2227"></a>
  <a href="https://github.com/gttealainctorw/FlashNode/releases"><img alt="Descargas" src="https://img.shields.io/github/downloads/gttealainctorw/FlashNode/total?label=descargas&color=FF6A2A&style=flat-square&labelColor=1D2227"></a>
  <a href="LICENSE.txt"><img alt="Licencia MIT" src="https://img.shields.io/github/license/gttealainctorw/FlashNode?label=licencia&color=9CC4EC&style=flat-square&labelColor=1D2227"></a>
  <img alt="Funciona en Chrome, Edge, Opera y Windows" src="https://img.shields.io/badge/funciona%20en-Chrome%20%C2%B7%20Edge%20%C2%B7%20Opera%20%C2%B7%20Windows-B3BCC4?style=flat-square&labelColor=1D2227">
</p>

[English](README.md) · **Español**

</div>

**FlashNode** graba MicroPython, tu propio firmware o un proyecto de GitHub en una placa ESP32 directamente desde el
navegador. Conectas la placa y FlashNode identifica el chip, comprueba que la imagen de verdad le corresponde y después
borra, escribe, verifica y reinicia la placa. No necesitas Python, esptool ni un entorno de compilación. Funciona en
**[flashnode.pages.dev](https://flashnode.pages.dev/?lang=es)** con Web Serial, y también hay una app para Windows.

<div align="center">
  <img src="docs/assets/demo.es.webp" alt="FlashNode Web grabando MicroPython en una ESP32-S3 simulada: progreso por segmentos con velocidad y tiempo restante, y al final el resultado Listo en dorado y el registro" width="100%">
  <br>
  <sub>Una ejecución real de la app web en modo demostración: detección, comprobación SHA-256, escritura, verificación y listo.</sub>
</div>

<div align="center">
  <a href="https://youtu.be/oZS0Ac0IGLY"><img src="docs/assets/video.webp" alt="Ver el video de FlashNode en YouTube: graba placas ESP32 desde el navegador, sin instalar nada" width="640"></a>
  <br>
  <sub>▶ <a href="https://youtu.be/oZS0Ac0IGLY">Ver el video en YouTube</a> (en inglés): programa, codifica y prueba placas ESP32 desde el navegador. Sin instalar nada.</sub>
</div>

## Empieza en un minuto

| Quieres… | Haz esto |
|---|---|
| **Poner MicroPython en una placa** | Abre [flashnode.pages.dev](https://flashnode.pages.dev/?lang=es) en Chrome, Edge u Opera de escritorio, pulsa **Conectar placa**, elige el puerto y pulsa **Grabar firmware**. |
| **Grabar tu propio `.bin`** | En la misma página elige **Firmware propio** y suelta el archivo o una carpeta de compilación de ESP-IDF / PlatformIO. FlashNode sugiere la dirección y rechaza una imagen hecha para otro chip. |
| **Usar un proyecto de GitHub** | Abre la pestaña **Proyecto**, pega el enlace del repositorio y FlashNode elige el archivo de la release o el proyecto de MicroPython que le toca a tu chip. |
| **Solo echar un vistazo** | Abre [la demostración](https://flashnode.pages.dev/?demo=esp32s3&lang=es). Simula una ESP32-S3 con una consola de MicroPython que responde. No toca hardware real. |
| **Usarlo sin conexión en Windows** | Instala [`FlashNode_Setup_3.2.0.exe`](https://github.com/gttealainctorw/FlashNode/releases/latest). No hacen falta permisos de administrador. |

## Contenido

[Por qué FlashNode](#por-qué-flashnode) · [Recorrido](#recorrido) · [Web o Windows](#web-o-windows) · [Asistente de IA](#asistente-de-ia-opcional) ·
[Seguridad](#seguridad-y-privacidad) · [Placas](#placas-compatibles) · [Instalación](#descarga-e-instalación) ·
[Problemas comunes](#problemas-comunes) · [Cómo funciona](#cómo-funciona) · [Compilar](#compilar-desde-el-código) ·
[Contribuir](#contribuir) · [Limitaciones](#limitaciones-conocidas)

## Por qué FlashNode

<table>
  <tr>
    <td width="33%" valign="top">
      <b>No se escribe nada sin verificar</b><br>
      Las imágenes de MicroPython están fijadas por SHA-256. Las tuyas deben nombrar en su cabecera el chip detectado,
      caber en la flash y no encimarse. Cada archivo se vuelve a comprobar justo antes de escribirlo.
    </td>
    <td width="33%" valign="top">
      <b>De un enlace de GitHub a una placa funcionando</b><br>
      Pega un repositorio, un ZIP, una carpeta o código. FlashNode encuentra el archivo de la release o el proyecto
      para tu chip, revisa los pines y lo graba o lo sube.
    </td>
    <td width="33%" valign="top">
      <b>Errores explicados con palabras claras</b><br>
      Unos 40 errores serie comunes (caída de tensión, reinicios en bucle, watchdog, módulo que falta…) se diagnostican
      en tu navegador, sin IA ni red. Un asistente opcional va más allá.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Un aula entera a la vez</b><br>
      Varias placas en paralelo, una receta que compartes con un enlace o un código QR, etiquetas, notas y un
      historial de grabaciones por dirección MAC.
    </td>
    <td valign="top">
      <b>Más que un grabador</b><br>
      Monitor serie y REPL, administrador de archivos, paquetes <code>mip</code>, configuración de Wi-Fi e Improv, una
      prueba de la placa con certificado imprimible y detección de memorias flash falsas.
    </td>
    <td valign="top">
      <b>Privado por diseño</b><br>
      Todo corre en tu computadora con una Content-Security-Policy estricta: sin scripts de terceros y sin cookies.
      Funciona sin conexión una vez cargado, en español y en inglés.
    </td>
  </tr>
</table>

## Recorrido

<table>
  <tr>
    <td width="50%" valign="middle">
      <h3>Proyecto: de un repositorio a la placa</h3>
      <p>Pega un enlace de GitHub, un ZIP o una carpeta. FlashNode reconoce binarios de releases, manifiestos de ESP
      Web Tools, carpetas de compilación y proyectos de MicroPython, CircuitPython, Arduino, PlatformIO y ESP-IDF.
      Elige el archivo para el chip conectado, comprueba su SHA-256 y valida la imagen antes de que llegue a la
      pestaña Grabar.</p>
      <p><sub>En la imagen: el ejemplo sin conexión incluido, verificado y validado para una ESP32-S3.</sub></p>
    </td>
    <td width="50%"><img src="docs/assets/project.es.webp" alt="Pestaña Proyecto: una release con un .bin para una ESP32-S3, SHA-256 verificado y validado como imagen completa" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/monitor.es.webp" alt="Pestaña Monitor: un ImportError en el REPL y el diagnóstico local 'No se encuentra un módulo' con tres cosas que probar" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Monitor: una consola que se explica sola</h3>
      <p>El REPL se abre justo después de grabar. Cuando algo falla, el diagnóstico local dice cuál es el problema y
      qué probar, sin IA y sin red. Si quieres más, un clic le pregunta al asistente; su respuesta muestra el modelo y
      qué tan seguro está.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <h3>Archivos, paquetes y Wi-Fi</h3>
      <p>Explora, edita, ejecuta, sube y descarga archivos de una placa con MicroPython por el REPL en modo raw. Cada
      escritura se vuelve a leer y se compara. Instala paquetes con <code>mip</code> sin Wi-Fi en la placa y configura
      Wi-Fi o Improv sin escribir código.</p>
    </td>
    <td width="50%"><img src="docs/assets/files.es.webp" alt="Pestaña Archivos: datos de la conexión con MicroPython, espacio usado y los archivos y carpetas de la placa" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/test.es.webp" alt="Pestaña Prueba: la placa pasó la prueba, 11 comprobaciones bien, entre ellas firmware, procesador, temperatura, flash, RAM, PSRAM, Wi-Fi, Bluetooth e I2C" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Prueba de la placa</h3>
      <p>Revisa el chip, la memoria, el Wi-Fi, el Bluetooth, el I2C y un LED (normal o NeoPixel) con los pines
      habituales de tu placa, detecta memorias flash falsificadas y termina con un certificado imprimible con código
      QR.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <h3>Aula</h3>
      <p>Prepara un lote de placas para un taller: varias al mismo tiempo, el progreso de cada una en vivo, reintenta
      las que fallaron, comparte la receta con un enlace o un código QR, imprime etiquetas y guarda el historial por
      dirección MAC.</p>
    </td>
    <td width="50%"><img src="docs/assets/classroom.es.webp" alt="Pestaña Aula: cuatro placas simuladas, dos grabando al 82 por ciento y dos en espera, con el avance general" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/settings.es.webp" alt="Ajustes: interruptor del asistente de IA y tarjetas de proveedores Z.ai GLM-4.7-Flash, Probar sin clave, SiliconFlow y Alibaba Qwen" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Trae tu propia IA, o ninguna</h3>
      <p>La IA es opcional y nunca bloquea nada. Elige un proveedor, empezando por Z.ai GLM-4.7-Flash porque su clave
      es gratis, o usa <i>Probar sin clave</i>. Desactívala y nada sale de tu navegador.</p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/flash-dark.es.webp" alt="Pestaña Grabar en el tema oscuro después de grabar: placa 3D, datos de la placa con el tamaño de la flash en dígitos de matriz de puntos, resultado Listo en dorado y registro" width="100%"></td>
    <td width="50%"><img src="docs/assets/flash-light.es.webp" alt="La misma pantalla en el tema claro" width="100%"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>Dos temas inspirados en una placa de circuito: una máscara de soldadura oscura y una hoja técnica clara. El naranja es para
    actuar, el dorado para lo correcto y verificado, el coral para los errores. Atajos: <kbd>D</kbd> detectar, <kbd>F</kbd> grabar, <kbd>Esc</kbd> detener.</sub></td>
  </tr>
</table>

<details>
<summary><b>En el teléfono</b></summary>
<br>
<p align="center"><img src="docs/assets/mobile.es.webp" alt="FlashNode Web en un teléfono: la pantalla de inicio y una placa simulada en la pestaña Grabar" width="560"></p>
<p align="center"><sub>Grabar necesita Web Serial, que solo ofrecen Chrome, Edge y Opera de escritorio. En el teléfono puedes explorar todo en modo demostración.</sub></p>
</details>

## Web o Windows

Empieza por la app web: hace más y no hay nada que instalar. La app de Windows cubre lo esencial de grabar, sin
conexión, y tiene el mismo aspecto.

| | **FlashNode Web** | **FlashNode para Windows** |
|---|---|---|
| Instalación | Nada: abre la página (se puede instalar como app) | Instalador, sin permisos de administrador |
| Funciona en | Chrome, Edge u Opera de escritorio (Web Serial) | Windows 10 y 11, 64 bits |
| MicroPython verificado con SHA-256 | Sí | Sí |
| Tu propio `.bin` o carpeta de compilación de ESP-IDF / PlatformIO | Sí | Sí |
| Revisión de seguridad: chip, direcciones, encimados, tamaño de la flash | Sí | Sí |
| Respaldar la flash antes | Sí, y restaurarla después | Sí |
| Varias placas | Vista de aula | Hasta tres en paralelo, modo taller |
| De un repositorio de GitHub a la placa | Sí | |
| Monitor y REPL, archivos, paquetes `mip`, Wi-Fi | Sí | |
| Prueba de la placa y certificado | Sí | |
| Asistente de IA opcional | Sí | |
| Registros | Historial de grabaciones por MAC | Reporte CSV del trabajo, exportar el registro |
| Actualizaciones | Aviso cuando se publica una versión nueva | Aviso en la barra de estado con enlace a la release |
| Sin conexión | Una vez cargada la página | Sí, después de la primera descarga de MicroPython por chip |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/desktop-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/desktop-light.webp">
  <img alt="FlashNode para Windows grabando tres placas: COM3 lista, COM5 escribiendo al 60 por ciento y COM7 con error y la causa en la consola" src="docs/assets/desktop-dark.webp" width="100%">
</picture>

## Asistente de IA (opcional)

El asistente analiza proyectos, adapta pines y explica errores serie. FlashNode funciona igual sin él.

| Proveedor | Clave | Notas |
|---|---|---|
| **Z.ai GLM-4.7-Flash** (recomendado) | Gratis | GLM-4.7-Flash, GLM-4.5-Flash y GLM-4.6V-Flash (visión), a través del relay de FlashNode |
| **Probar sin clave** | Ninguna | Workers AI en el servicio propio de FlashNode; cupo diario compartido por todos, 40 peticiones por IP al día |
| SiliconFlow | Cupo gratis | Modelos pequeños gratis como Qwen3-8B y GLM-4-9B |
| Alibaba Model Studio (Qwen) | Cupo gratis | 1M de tokens por modelo durante 90 días en una cuenta nueva |
| OpenRouter (modelos `:free`) | Cupo gratis | Unas 50 peticiones al día |
| Google Gemini, Groq, Cerebras, Mistral | Nivel gratis | Con límites por minuto o por día |
| DeepSeek, Anthropic Claude | De pago | Pagas por uso |
| Ollama, LM Studio | Local | Gratis y privado, corre en tu computadora |

> [!NOTE]
> Las claves se quedan en memoria salvo que marques *Recordar en este dispositivo*; entonces se cifran con AES-GCM
> usando una clave no extraíble guardada en IndexedDB. Los secretos que aparecen en registros y código (claves, tokens,
> contraseñas) se ocultan antes de enviar nada, y cada respuesta de la IA se revisa y se te muestra antes de aplicarla.

## Seguridad y privacidad

- **No se escribe nada sin verificar.** Las imágenes del catálogo deben coincidir con un SHA-256 fijado (ESP32,
  ESP32-C3) o con el que se registró en su primera descarga (confianza en el primer uso para ESP32-S2 y S3, marcadas
  así hasta fijarlas). Las descargas son solo por HTTPS y con tamaño máximo, se escriben en un archivo temporal y solo
  se colocan en su lugar después de verificarlas; las imágenes en caché se vuelven a comprobar antes de cada uso.
- **El firmware propio** debe ser una imagen ESP válida cuya cabecera nombre el chip detectado. Las partes deben estar
  alineadas, no encimarse y caber en la flash de la placa. Las carpetas de compilación no pueden apuntar a archivos
  fuera de ellas.
- **La app web** corre por completo en tu navegador con una Content-Security-Policy estricta, no carga nada de
  terceros y nunca acepta una URL de firmware desde la barra de direcciones. Tres pequeñas Cloudflare Pages Functions
  solo hacen lo que una página estática no puede: traer releases de GitHub y paquetes de MicroPython (CORS), reenviar
  las peticiones a Z.ai y servir el nivel de IA sin clave.
- **Las visitas se cuentan de forma anónima, en el servidor.** Cada carga de página añade un registro con el país, el
  sitio de origen, la familia del navegador, si es teléfono o computadora, el idioma del navegador y una etiqueta
  `?ref=` opcional. No corre ningún script en la página para esto y no se guarda ninguna cookie. Nunca se guardan la
  IP, el user agent completo ni el origen completo, así que dos visitas no se pueden relacionar. Los registros se
  conservan tres meses (Cloudflare Workers Analytics Engine). Código:
  [`web/functions/_lib/visits.ts`](web/functions/_lib/visits.ts).
- **La app de escritorio** ejecuta esptool en un proceso hijo con una lista de argumentos (sin shell), comprueba los
  nombres de puertos serie contra una lista permitida, restringe la búsqueda de DLL y neutraliza fórmulas de hoja de
  cálculo en los reportes CSV. Su búsqueda de actualizaciones solo lee `version.json` de este repositorio; nunca
  descarga ni ejecuta nada por su cuenta.

¿Encontraste una vulnerabilidad? Repórtala en privado por correo (ver [Comentarios y contacto](#comentarios-y-contacto))
en lugar de abrir un issue público.

## Placas compatibles

| Chip | MicroPython del catálogo | Estado |
|---|---|---|
| ESP32 | v1.24.0 `ESP32_GENERIC` en 0x1000 | **Validado físicamente** en la 1.0.0 (ESP32-D0WD-V3, CH340) |
| ESP32-S2 | v1.24.0 `ESP32_GENERIC_S2` en 0x1000 | Compatible, sin validación física |
| ESP32-S3 | v1.24.0 `ESP32_GENERIC_S3` en 0x0 | Compatible, sin validación física |
| ESP32-C3 | v1.24.0 `ESP32_GENERIC_C3` en 0x0 | Compatible, sin validación física |

**Tu propio firmware** puede ser para cualquier chip que soporte esptool (ESP32-C2, C5, C6, C61, H2, P4 y más) siempre
que la cabecera de la imagen nombre el chip detectado. La validación física de la 1.0.0 cubrió la detección, el borrado
y la escritura completos, la verificación, el reinicio al REPL, grabar varias veces, un puerto ocupado y la
recuperación después de una escritura interrumpida. Lo que vino después se probó con pruebas automáticas y placas
simuladas, así que **los resultados con hardware real son muy bienvenidos**.

## Descarga e instalación

| Versión | Cómo obtenerla |
|---|---|
| **Web** | Abre **<https://flashnode.pages.dev>** en Chrome, Edge u Opera de escritorio. No hay nada que instalar. |
| **Windows** | [`FlashNode_Setup_3.2.0.exe`](https://github.com/gttealainctorw/FlashNode/releases/latest) en la última release, con `SHA256SUMS.txt` para verificarlo. |

Comprueba el instalador en PowerShell antes de abrirlo y compara el resultado con `SHA256SUMS.txt`:

```powershell
Get-FileHash .\FlashNode_Setup_3.2.0.exe -Algorithm SHA256
```

<details>
<summary><b>Instalar y actualizar la app de Windows</b></summary>

1. Descarga `FlashNode_Setup_3.2.0.exe` de la [última release](https://github.com/gttealainctorw/FlashNode/releases/latest).
2. Ábrelo. Por defecto se instala solo para tu usuario, así que **no necesitas permisos de administrador**; un
   administrador puede elegir *Instalar para todos los usuarios*.
3. Sigue el asistente (si quieres, marca *Crear un acceso directo en el escritorio*) y abre **FlashNode** desde el menú
   Inicio.

Requisitos: Windows 10 u 11 de 64 bits y el controlador USB de tu placa (CH340, CP210x, FTDI…; las placas con USB
nativo no lo necesitan). Hace falta internet la primera vez que grabas MicroPython en una familia de chips; después
funciona sin conexión, y el firmware propio nunca necesita red. **No** necesitas Python ni esptool.

El instalador no está firmado, así que SmartScreen puede mostrar *"Windows protegió tu PC"* la primera vez: elige *Más
información → Ejecutar de todas formas*.

**Actualizar.** Desde la 3.2.0, la app revisa este repositorio al abrirse. Cuando hay una versión nueva, la barra de
estado muestra *Update available*; haz clic para abrir la página de la release y ejecuta el instalador nuevo encima del
anterior. Reemplaza la instalación en su lugar y conserva tu configuración. Las versiones hasta la 3.0.0 no buscan
actualizaciones, así que instala la 3.2.0 a mano una vez. Para desinstalar, ve a *Configuración → Aplicaciones*.

</details>

<details>
<summary><b>Usar la app de Windows</b></summary>

La app de escritorio está en inglés; los nombres de botones van tal como aparecen en pantalla.

1. Conecta la placa o las placas por USB y abre FlashNode. En menos de dos segundos aparece cada puerto y se identifica;
   **Ready** significa que el chip se puede grabar con el firmware elegido. Las luces TX/RX de la barra superior
   muestran la conexión.
2. En el panel **Firmware** elige *MicroPython (official)* o *Custom firmware* (*Choose .bin…* o *Choose build
   folder…*). Para un solo `.bin`, revisa la dirección sugerida. Las placas cuyo chip no coincide muestran
   *Incompatible firmware*.
3. Elige las opciones: velocidad de escritura, *Erase flash first*, *Back up current flash first*, *Workshop mode*.
4. Marca las placas (o *Select all*) y pulsa **Flash N devices**; **Stop** cancela.
5. Sigue cada fila: *Connecting → (Backing up) → Erasing → Writing → Done*. La consola guarda la salida de esptool.

Qué esperar: la detección tarda cerca de un segundo por placa (*Port busy* significa que otro programa tiene el puerto
abierto). Escribir la imagen de 1.7 MB del ESP32 tarda unos dos minutos a 115200 baudios y varias veces menos a 460800
o 921600, con vuelta automática a 115200 si falla. Una placa interrumpida a media escritura se recupera: grábala otra
vez.

</details>

## Problemas comunes

<details>
<summary><b>¿Mi placa no aparece?</b></summary>

1. Usa un cable USB que transmita datos. Muchos cables solo cargan.
2. Conecta la placa directo a la computadora, no a un hub, y prueba otro puerto.
3. Instala el controlador de tu chip USB (CP210x o CH340 / CH9102) si no aparece ningún puerto.
4. Cierra el IDE de Arduino, otros monitores serie y otras pestañas del navegador que puedan estar usando el puerto.
5. Si sigue fallando, pon la placa en modo BOOT (abajo) y vuelve a conectar.

</details>

<details>
<summary><b>¿Qué es el modo BOOT y cuándo lo necesito?</b></summary>

El modo BOOT (modo de descarga) hace que el chip espere firmware nuevo en vez de ejecutar el anterior. FlashNode pone
en ese modo a la mayoría de las placas por sí solo; hazlo a mano solo si la detección sigue fallando:

1. Mantén pulsado **BOOT** (puede decir IO0 o GPIO0).
2. Sin soltarlo, pulsa y suelta **EN** (o RESET).
3. Suelta BOOT y vuelve a conectar. Al terminar de grabar, pulsa EN para arrancar el programa nuevo.

Las placas con USB nativo (S2, S3, C3, C6) suelen entrar solas en este modo. Las placas sin botón BOOT se pueden
conectar mientras llevas GPIO0 a GND.

</details>

<details>
<summary><b>La grabación se detuvo a la mitad</b></summary>

No se pierde nada para siempre: el cargador de arranque está en la ROM, así que la placa siempre se puede volver a
grabar. Baja la velocidad a 115200, usa un cable más corto u otro puerto y pulsa **Grabar** otra vez. Si el error se
repite, el diagnóstico de la pestaña Monitor y el registro suelen decir la causa (alimentación, cable, chip
equivocado).

</details>

## Cómo funciona

```mermaid
flowchart LR
    A["Conectas<br/>la placa"] --> B["Identifica el chip<br/>MAC, flash, PSRAM, USB"]
    B --> C{"Firmware"}
    C -->|MicroPython| D["SHA-256 fijado"]
    C -->|.bin o carpeta de compilación| E["La cabecera nombra el chip<br/>alineación, encimados, tamaño"]
    C -->|Repo de GitHub| F["Archivo para este chip<br/>SHA-256 comprobado"]
    D & E & F --> G["Respaldo opcional"]
    G --> H["Borra, escribe, verifica<br/>reinicia en el firmware"]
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
    APP -.->|tu clave| EXT["Otros proveedores de IA<br/>Ollama y LM Studio locales"]
```

<p>
  <img alt="Svelte 5" src="https://img.shields.io/badge/Svelte_5-FF3E00?style=flat-square&logo=svelte&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="three.js" src="https://img.shields.io/badge/three.js-1D2227?style=flat-square&logo=threedotjs&logoColor=white">
  <img alt="esptool-js" src="https://img.shields.io/badge/esptool--js-E7352C?style=flat-square&logo=espressif&logoColor=white">
  <img alt="Web Serial" src="https://img.shields.io/badge/Web_Serial-1D2227?style=flat-square&logo=googlechrome&logoColor=white">
  <img alt="Cloudflare Pages" src="https://img.shields.io/badge/Cloudflare_Pages-F38020?style=flat-square&logo=cloudflarepages&logoColor=white">
  <img alt="Python 3.13" src="https://img.shields.io/badge/Python_3.13-3776AB?style=flat-square&logo=python&logoColor=white">
  <img alt="PySide6" src="https://img.shields.io/badge/PySide6-41CD52?style=flat-square&logo=qt&logoColor=white">
</p>

La app web maneja esptool-js por Web Serial; la placa 3D se dibuja con three.js y pasa a una ilustración si no hay
WebGL o si el sistema pide reducir el movimiento. La app de escritorio nunca llama a un Python ni a un esptool del
sistema: cada operación corre en un proceso hijo que ejecuta `app/esptool_helper.py` (desde el código) o
`FlashNode.exe --esptool …` (empaquetada), que le devuelve a la interfaz el progreso, los datos del chip y los errores
clasificados. `FlashNode.exe --esptool self-test` comprueba una copia instalada.

<details>
<summary><b>Estructura del repositorio</b></summary>

```
web/                    FlashNode Web (Svelte 5, TypeScript, esptool-js, three.js), ver web/README.md
├── src/                interfaz y sistema de diseño, sesiones, firmware, análisis de repos, MicroPython, IA
└── functions/          Cloudflare Pages Functions (/api/proxy, /api/ai/free, /api/ai/relay)
app/                    app de escritorio (Python 3.13, PySide6)
├── main.py             punto de entrada; también despacha el modo auxiliar --esptool
├── controller.py       interfaz ↔ backend: escaneo, identificación, trabajos, cancelar, modo taller, reportes
├── workers.py          hilos QThread que envuelven las llamadas bloqueantes
├── flasher.py          detect_ports() y flash(): detectar → firmware → respaldo → borrar → escribir
├── esptool_helper.py   proceso hijo que corre esptool y reporta @@PROGRESS / @@CHIP / @@ERROR
├── chips.py            nombres de chips, direcciones y compilaciones de MicroPython
├── firmware.py         catálogo de MicroPython, descargas verificadas y caché
├── firmware_image.py   lectura de imágenes ESP y revisión de seguridad del firmware propio
├── firmware_source.py  archivos .bin y carpetas de compilación de ESP-IDF / PlatformIO (flasher_args.json)
├── updater.py          aviso de actualización desde version.json
├── report.py           reporte CSV del trabajo y exportación del registro
├── security.py         endurecimiento del proceso (búsqueda de DLL)
└── ui/                 tokens de diseño, fuentes, componentes y vistas
tests/                  pruebas de escritorio, salidas reales de esptool, generadores de imágenes sintéticas
tools/build_release.py  proceso de release (PyInstaller + Inno Setup + sumas de verificación)
```

</details>

## Compilar desde el código

**Web** (Node 22 o más nuevo):

```powershell
cd web
npm ci
npm run dev      # servidor de desarrollo
npm test         # unas 1,500 pruebas unitarias
npm run build    # descarga y verifica las imágenes de MicroPython, luego genera dist/
```

Publicarla paso a paso: [`web/DEPLOY.md`](web/DEPLOY.md). Funciones y arquitectura: [`web/README.md`](web/README.md).

**Escritorio** (Python 3.13 en Windows; probado con PySide6 6.11, esptool 5.2.0, pyserial 3.5, PyInstaller 6.19 e Inno
Setup 6):

```powershell
git clone https://github.com/gttealainctorw/FlashNode.git
cd FlashNode
py -3.13 -m pip install -r requirements.txt
py -3.13 -m app.main
```

```powershell
py -3.13 -m unittest discover -s tests -t .    # 349 pruebas, sin hardware
py -3.13 -m pip install -r requirements-build.txt
py -3.13 tools\build_release.py                 # dist\FlashNode\ y release\FlashNode_Setup_<versión>.exe
```

La versión sale solo de `version.json`. Ninguna de las dos suites necesita hardware: reproducen salidas reales de
esptool y usan imágenes sintéticas, servidores falsos y placas simuladas. Al publicar la app de escritorio, primero
publica la release en GitHub y después sube el nuevo `version.json`, para que el aviso de actualización nunca apunte a
una release sin instalador.

<details>
<summary><b>Novedades de la 3.2, 3.1, 3.0 y 2.0</b></summary>

**3.2**
- Aspecto nuevo en la web y en Windows, inspirado en la propia placa de circuito: un tema oscuro de máscara de
  soldadura y uno claro de hoja técnica, Instrument Sans y Geist Mono, botones tipo tecla, paneles y avisos con
  serigrafía, una barra de progreso por segmentos, luces TX/RX para la conexión, un sello dorado de verificado y
  lecturas en matriz de puntos.
- Web: la placa 3D entra subiendo, cambia de forma cuando cambia el chip y muestra una vista despiezada corta la
  primera vez que se detecta cada forma de placa (nada se mueve si está activado reducir el movimiento).
- Windows: las fuentes incluidas por fin cargan, y la app avisa cuando sale una versión nueva.

**3.1**
- Pestaña Proyecto: el cuadro de código pasa a ser un editor al estilo de VS Code, con explorador, pestañas, colores de
  sintaxis, autocompletado, problemas de Python, barra de estado y los atajos de siempre. La pestaña Archivos usa el
  mismo editor.
- Un aviso de actualización y una tarjeta de novedades cuando se publica una versión nueva de la app web.

**3.0**
- FlashNode Web rehecha en Svelte 5 y TypeScript, con un escenario 3D de la placa.
- Pestaña Proyecto: de un enlace de GitHub, un ZIP, una carpeta o código a una placa funcionando.
- Archivos de MicroPython por el REPL en modo raw, paquetes `mip`, Wi-Fi e Improv, prueba de la placa con certificado,
  detección de flash falsa.
- Aula: recetas, varias placas a la vez, enlaces y QR para compartir, etiquetas, historial por MAC, restaurar
  respaldos.
- IA opcional con tu propia clave, con Z.ai GLM-4.7-Flash como primera sugerencia, más un nivel sin clave.

**2.0**
- Firmware propio: un solo `.bin` con dirección sugerida, o una carpeta de compilación de ESP-IDF / PlatformIO.
- Revisión de seguridad contra imágenes para otro chip, partes encimadas, partes fuera de la flash y archivos que
  cambiaron después de elegirlos.
- Descargas verificadas, la primera FlashNode Web, interfaz de escritorio nueva con temas, respaldo, *Stop*, modo
  taller y reportes CSV.

Lista completa: [RELEASE_NOTES.md](RELEASE_NOTES.md).

</details>

## Contribuir

Toda ayuda es bienvenida: reportes de errores e ideas, **pruebas con hardware real** (sobre todo ESP32-S2, S3, C3 y las
funciones nuevas), fijar el SHA-256 de las imágenes de S2 y S3, más chips y firmware, documentación, interfaz y
accesibilidad, y pruebas automáticas.

Fork → rama → cambio → corre las pruebas (`npm test` en `web/`, `py -3.13 -m unittest discover -s tests -t .`) → pull
request. Mantén los pull requests enfocados y cuenta qué probaste y en qué hardware. Más detalles en
[CONTRIBUTING.md](CONTRIBUTING.md).

## Comentarios y contacto

Sugerencias, reportes de errores, resultados con otras placas y propuestas de colaboración son bienvenidos.

- Issues de GitHub: <https://github.com/gttealainctorw/FlashNode/issues>
- Correo: **carlosaalain@gmail.com**

## Limitaciones conocidas

- Solo el ESP32 (D0WD-V3) se validó físicamente, en la 1.0.0. ESP32-S2, S3, C3 y las funciones desde la 2.0 se
  probaron solo con pruebas automáticas y placas simuladas.
- Grabar necesita Chrome, Edge u Opera de escritorio (Web Serial). Firefox, Safari y los navegadores de teléfono pueden
  abrir la demostración pero no grabar.
- El nivel de IA sin clave comparte un cupo diario de Workers AI y permite 40 peticiones por IP al día; para uso
  frecuente, añade tu propia clave gratis.
- La app de escritorio es solo para Windows. Su ejecutable y su instalador no están firmados (SmartScreen avisa la
  primera vez), y avisa de las actualizaciones pero no las instala por sí sola. Pon `FLASHNODE_UPDATE_URL` vacía para
  apagar la comprobación.

## Licencia

MIT, ver [LICENSE.txt](LICENSE.txt). Las imágenes de MicroPython vienen de micropython.org con su propia licencia MIT.
esptool es GPL-2.0-or-later y se incluye sin modificar; esptool-js es Apache-2.0. Instrument Sans y Geist Mono usan la
SIL Open Font License 1.1.

<div align="center">
  <br>
  <a href="https://flashnode.pages.dev/?lang=es"><b>flashnode.pages.dev</b></a>
  <br>
  <sub>Si FlashNode te ahorró tiempo, una estrella ayuda a que otros makers lo encuentren.</sub>
</div>
