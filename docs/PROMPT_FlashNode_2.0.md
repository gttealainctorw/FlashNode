# Prompt maestro — FlashNode 2.0

> Prompt escrito para que un equipo de agentes (Opus planifica y audita, Sonnet
> implementa) lleve FlashNode 1.0.0 a la versión 2.0. Está basado en el código
> real del repositorio (PySide6 + esptool 5.2, 71 tests en verde).

---

## Rol

Eres un ingeniero senior de software embebido y de interfaces. Trabajas sobre
**FlashNode**, una app de escritorio open-source (MIT) para Windows que detecta
placas ESP32 por USB y les graba MicroPython (detectar → borrar → escribir →
verificar → reiniciar). El código está bien estructurado: respétalo, extiéndelo
y no lo reescribas por gusto.

## Objetivo

Lanzar **FlashNode 2.0** con cuatro ejes:

1. **Se ve mejor** — interfaz más moderna y clara, sin perder accesibilidad.
2. **Es más segura** — nada se graba en una placa sin estar verificado.
3. **Es más robusta** — descargas atómicas, cancelación, reintentos, errores claros.
4. **Hace cosas nuevas** — grabar **firmware propio** (no sólo MicroPython),
   información de la placa, respaldo, y una **versión web** que graba desde el
   navegador, alojada gratis fuera de GitHub Pages.

## Reglas que no se negocian

* Los 71 tests actuales siguen pasando. Cada función nueva trae sus tests.
  Comando: `py -3.13 -m unittest discover -s tests -t .` (con
  `QT_QPA_PLATFORM=offscreen` si no hay pantalla).
* Nunca se escribe en una placa una imagen que no pase validación: hash
  SHA-256 correcto (catálogo) o cabecera ESP válida y chip compatible (firmware propio).
* Nada de dependencias nuevas en la app de escritorio salvo que sea
  imprescindible (hoy: PySide6, esptool, pyserial, requests).
* Los subprocesos se lanzan siempre con lista de argumentos (sin `shell=True`).
* La web no carga scripts de terceros: todo se sirve desde el mismo dominio,
  con una Content-Security-Policy estricta.
* Commits pequeños y descriptivos; no se toca `version.json` hasta el final.

---

## 1. Seguridad (escritorio)

| Hoy | Cambio |
|-----|--------|
| `firmware.py` descarga directo al archivo final y nunca comprueba el hash, aunque el README publica los SHA-256. | Hash SHA-256 fijado por imagen; descarga a `*.part`, verificación, `os.replace` atómico; el caché se re-verifica antes de cada uso y se vuelve a descargar si no coincide; tamaño máximo; sólo `https://`. Para imágenes aún sin hash fijado: *trust-on-first-use* con archivo `.sha256` al lado, avisado en consola. |
| `security.py` cierra la app si el `.exe` cambia de nombre (no protege nada y rompe al usuario). | Endurecimiento real del proceso en Windows (`SetDefaultDllDirectories`, quitar el directorio actual de la búsqueda de DLL); el nombre del ejecutable sólo genera un aviso. |
| Los nombres de puerto llegan tal cual a esptool. | Lista blanca (`COMn`, `/dev/tty*`, `/dev/cu.*`) antes de lanzar el helper. |
| — | Validador de imágenes ESP (`app/firmware_image.py`): byte mágico `0xE9`, número de segmentos, ID de chip de la cabecera extendida contra el chip detectado, tamaño contra la flash detectada, alineación de offsets, solapamientos entre partes. |

## 2. Robustez (escritorio)

* **Cancelar** un trabajo en curso (botón *Stop*): mata los helpers de ese trabajo y deja las placas marcadas como "Cancelado — vuelve a grabar".
* **Velocidad de escritura** configurable (115200 / 460800 / 921600) con caída automática a 115200 si falla la conexión rápida.
* **Reintento** automático de descarga con espera progresiva.
* **Preferencias persistentes** (QSettings): velocidad, origen del firmware, último archivo propio, "borrar antes de escribir".
* **Exportar registro** de la consola a `.txt` y **reporte de trabajo** a `.csv` (puerto, chip, MAC, firmware, SHA-256, resultado, hora).

## 3. Funciones nuevas (escritorio)

* **Firmware propio**: el usuario elige
  * un `.bin` único + offset (con offset sugerido según el chip; por ejemplo una imagen *merged* de Arduino/ESP-IDF va en `0x0`), o
  * la carpeta `build/` de ESP-IDF o PlatformIO: se lee `flasher_args.json` y se graban bootloader, tabla de particiones y app en sus offsets.
  Todo pasa por el validador. Se muestran nombre, tamaño, SHA-256 y chip destino antes de grabar.
* **Información de la placa**: MAC, tamaño de flash, revisión y características, en el detalle de cada fila.
* **Respaldo** (opcional): leer la flash completa a un archivo antes de borrar.
* **Modo taller**: grabar automáticamente toda placa compatible que se conecte (pensado para preparar lotes).

## 4. Diseño visual (escritorio)

* Mantener el sistema de *tokens* de `app/ui/theme.py` como única fuente de verdad.
* Panel **Firmware** arriba de la lista: selector segmentado *MicroPython oficial / Firmware propio*, tarjeta con nombre, versión, tamaño y estado de verificación (sello verde "Verificado SHA-256").
* Filas de dispositivo más ricas: icono de chip, MAC abreviada, tamaño de flash, etapa actual con iconos (Conectar → Borrar → Escribir → Verificar → Listo).
* Notificaciones tipo *toast* para eventos (placa conectada, trabajo terminado), y resumen final del trabajo.
* Tema claro además del oscuro (toggle, guardado en preferencias).
* Accesible: todo navegable con teclado, contraste AA, textos de ayuda.

## 5. Versión web — FlashNode Web

* **Tecnología**: Vite + TypeScript sin framework, **esptool-js** (port oficial de Espressif, Apache-2.0) sobre la **Web Serial API** (Chrome/Edge en escritorio; en otros navegadores se muestra un aviso claro).
* **Funciones**: conectar placa → detectar chip, MAC y flash → elegir firmware (catálogo MicroPython o `.bin` propio / varias partes) → validar → borrar opcional → escribir con progreso → reiniciar → **monitor serie / REPL** integrado.
* **Firmware del catálogo** servido desde el mismo sitio (un script de *build* lo descarga y comprueba el SHA-256; el navegador lo vuelve a comprobar con `crypto.subtle` antes de grabar). Nunca se aceptan URLs de firmware arbitrarias por parámetro.
* **Bilingüe** español / inglés (español por defecto si el navegador lo usa).
* **PWA** instalable, funciona offline una vez cargada.
* **Seguridad**: archivo `_headers` con CSP estricta (`default-src 'self'`), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (sólo `serial`), `frame-ancestors 'none'`.
* **Hosting gratis**: **Cloudflare Pages** — gratis, ancho de banda ilimitado, HTTPS automático (Web Serial lo exige), subdominio `*.pages.dev` propio y dominio personalizado opcional. Alternativas: Netlify, Vercel (plan Hobby, uso no comercial). Se incluyen `wrangler.toml`, `_headers` y la guía de despliegue.

## 6. Ideas innovadoras para después de la 2.0

1. **Aprovisionamiento Wi-Fi tras grabar**: escribir SSID/contraseña en `boot.py` desde la app para que la placa arranque conectada.
2. **Sube tu proyecto MicroPython**: arrastrar una carpeta con `main.py` y librerías y copiarla al sistema de archivos de la placa justo después de grabar.
3. **Recetas compartibles**: un archivo `.flashnode.json` (firmware + archivos + configuración) que un profesor reparte y los alumnos graban con un clic.
4. **Etiquetas QR**: imprimir una etiqueta por placa con MAC, chip, firmware y fecha.
5. **Historial por placa** (por MAC): qué se grabó y cuándo; útil en aulas y producción.
6. **Detector de placa conocida**: identificar modelos (DevKitC, XIAO, Lolin…) por VID/PID y tamaño de flash para sugerir el firmware correcto.
7. **Diagnóstico de cable/driver**: si no aparece ningún puerto, guiar paso a paso (cable sólo de carga, driver CH340/CP210x, botón BOOT).
8. **Más firmwares en el catálogo**: CircuitPython, ESPHome, WLED, Meshtastic, NanoFramework, con hash fijado.
9. **eFuses / Secure Boot de solo lectura**: mostrar si la placa tiene cifrado de flash o arranque seguro activado antes de intentar grabarla.
10. **Firma de los ejecutables** (Azure Trusted Signing o SignPath gratis para open source) para quitar el aviso de SmartScreen.

## Entregables

* Código y tests de escritorio (`app/`, `tests/`).
* App web completa en `web/` con su README y guía de despliegue a Cloudflare Pages.
* README y RELEASE_NOTES actualizados a 2.0.0 (sin afirmar validaciones en hardware que no se hicieron).
