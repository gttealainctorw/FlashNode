# Despliegue de FlashNode Web (hosting gratuito)

FlashNode Web es un sitio **estático** (HTML, JS, CSS e imágenes de firmware) con tres
**Pages Functions** pequeñas en `functions/` (proxy de descargas, relé de IA e IA gratuita).
No necesita base de datos. El destino es **Cloudflare Pages**; el sitio publicado vive en
**https://flashnode.pages.dev**.

> No usamos GitHub Pages: no permite fijar las cabeceras de seguridad (CSP,
> `Permissions-Policy`, etc.) que el archivo `public/_headers` define para esta app.

## Por qué Cloudflare Pages

* Plan gratuito con sitios estáticos y ancho de banda sin límite publicado
  (revisa los límites vigentes en cloudflare.com: cambian con el tiempo).
* **HTTPS automático**. Web Serial solo funciona en páginas HTTPS (o `localhost`),
  así que esto es imprescindible.
* Subdominio propio `*.pages.dev`. El proyecto se llama `flashnode`, así que la
  dirección será algo como `https://flashnode.pages.dev`; **el nombre real depende
  de la disponibilidad** (si ya está ocupado, Cloudflare añade un sufijo).
* Dominio personalizado opcional (Pages → *Custom domains*).
* Lee `public/_headers`, que ya incluye la CSP estricta y el resto de cabeceras.

## Antes de desplegar: el firmware

El build descarga las imágenes de MicroPython (`npm run fetch-firmware`) y comprueba su
SHA-256. Cosas a saber:

* Las cuatro imágenes (**ESP32**, **S2**, **S3** y **C3**) tienen el hash fijado en
  `firmware.sources.json`. Si añades una imagen nueva sin hash, la primera descarga lo
  registra en `firmware.lock.json` (*trust on first use*) y avisa con un mensaje grande:
  compáralo con otra fuente y fíjalo.
* Si el SHA-256 no coincide, el build **falla** a propósito (la imagen se borra).
* Si el servidor de compilación no tiene red, el build **no falla**: el catálogo solo
  lista las imágenes presentes y la web muestra las demás como «No incluida en esta
  versión: usa Firmware propio».

## Ruta 1: integración con Git (para un proyecto nuevo)

1. Sube el repositorio a GitHub (o GitLab).
2. En el panel de Cloudflare: **Workers & Pages → Create → Pages → Connect to Git** y
   elige el repositorio.
3. Configura el proyecto:
   * **Project name**: `flashnode`
   * **Production branch**: `main`
   * **Root directory** (*Path*): `web`
   * **Build command**: `npm run build`
   * **Build output directory**: `dist`
4. En **Settings → Environment variables** (Production y Preview) añade
   `NODE_VERSION` = `22`.
5. Guarda y despliega. Cada `git push` a la rama de producción vuelve a publicar el
   sitio; las demás ramas generan *previews*.

## Ruta 2: subida directa con Wrangler

Sin conectar el repositorio, desde tu equipo:

```bash
cd web
npm ci
npm run build            # descarga el firmware, compila y genera dist/
npx wrangler login       # abre el navegador para autorizar tu cuenta
npx wrangler pages deploy dist --project-name flashnode
```

Ejecútalo **desde `web/`**: así Wrangler encuentra `functions/` y las sube junto al sitio.
`wrangler.toml` ya define `name = "flashnode"`, `pages_build_output_dir = "dist"`, la fecha de
compatibilidad y el enlace de **Workers AI** (`[ai] binding = "AI"`), que usa `/api/ai/free`.

Para probar antes de publicar en producción, despliega a una rama de vista previa:
`npx wrangler pages deploy dist --project-name flashnode --branch preview`
(queda en `https://preview.flashnode.pages.dev`).
Si no tienes red o no quieres descargar el firmware, usa `npm run build:offline`
(el catálogo saldrá vacío y solo funcionará «Firmware propio»).

## Ruta 3: GitHub Actions (la que usa flashnode.pages.dev)

El proyecto `flashnode` se creó con subida directa (Ruta 2), y Cloudflare no deja conectar
a Git un proyecto así. Para que cada cambio en GitHub llegue a la web sin cambiar de
dirección, el workflow `.github/workflows/deploy-web.yml` hace la Ruta 2 en GitHub:

* Se ejecuta en cada `git push` a `main` que cambie algo en `web/` (o el propio workflow), y
  a mano desde **Actions → Publicar web → Run workflow**.
* Pasos: `npm ci`, `npm test`, `npm run build` (descarga y verifica el firmware, chequeo de
  tipos) y `wrangler pages deploy dist --project-name flashnode --branch main`. Si una
  prueba o el build fallan, no se publica nada y el sitio sigue con la versión anterior.
* Solo un despliegue a la vez; si llegan dos pushes seguidos, el segundo espera.

Configuración (una sola vez):

1. En el panel de Cloudflare: **My Profile → API Tokens → Create Token → Custom token**.
   * Permiso: **Account → Cloudflare Pages → Edit**.
   * Account Resources: solo tu cuenta.
   * Crea el token y cópialo (Cloudflare lo muestra una sola vez).
2. Copia el **Account ID** (aparece en *Workers & Pages*, columna derecha, o en la URL del
   panel: `dash.cloudflare.com/<account id>/…`).
3. Guárdalos como secretos del repositorio, en GitHub (**Settings → Secrets and variables →
   Actions → New repository secret**) o con la CLI de GitHub desde la raíz del repositorio:

   ```powershell
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```

   Cada comando pide el valor sin mostrarlo en pantalla.
4. Corre el workflow una vez a mano (**Run workflow**) o haz un push, y revisa que termine
   en verde. Cloudflare lista el despliegue con el commit de GitHub
   (`npx wrangler pages deployment list --project-name flashnode`).

Los cambios que no tocan `web/` (la app de escritorio, los README) no vuelven a publicar la
web. La Ruta 2 sigue sirviendo para publicar a mano o en `preview`.

## Las Functions y la IA gratuita

* `/api/proxy` y `/api/ai/relay` no necesitan configuración.
* `/api/ai/free` usa el enlace `AI` de `wrangler.toml`. En el plan gratuito de Workers la
  asignación diaria de Workers AI es un **límite duro**: cuando se agota, la ruta responde
  `quota_exhausted` y no se cobra nada. Además cada IP tiene 40 peticiones al día.
* Si conectas el repositorio por Git (Ruta 1), comprueba en *Settings → Functions → Bindings*
  que el enlace **Workers AI** se llama `AI`.
* `wrangler pages dev` con el enlace de IA necesita un subdominio `workers.dev` registrado en
  la cuenta; para probar en local sin él, usa `npm run preview` (sin Functions) o una rama de
  vista previa.

## Visitas (contador anónimo y tablero)

La web cuenta las visitas en el servidor, sin scripts ni cookies:

* `functions/_middleware.ts` corre solo para la página y `/api/*` (lo fija `public/_routes.json`; los archivos
  estáticos no pasan por Functions). Por cada carga de la página de **flashnode.pages.dev** escribe un registro en
  **Workers Analytics Engine** (dataset `flashnode_visits`, enlace `VISITS` en `wrangler.toml`).
* Qué guarda y qué no: `functions/_lib/visits.ts`. No cuenta bots, vistas previas (`*.flashnode.pages.dev`),
  prefetch ni pruebas locales. Nunca guarda IP, user agent completo, URL de origen completa ni cookies.
* Plan gratuito: 100 000 registros al día; los datos duran tres meses. El dataset se crea solo con la primera visita
  después de desplegar.
* Para medir de dónde viene la gente, comparte enlaces con etiqueta: `https://flashnode.pages.dev/?ref=hn`,
  `?ref=reddit`, `?utm_source=...`.

**Tablero** (en tu equipo, privado): `npm run stats -- --open` desde `web/` genera `stats-out/dashboard.html` (fuera de
git) con las visitas de los últimos 30 días (`--days 7` para menos) y los números de GitHub (estrellas, visitas y
clones del repositorio, de dónde llegan, descargas del instalador). GitHub usa tu sesión de `gh`. Para las visitas:

1. En Cloudflare: **My Profile → API Tokens → Create Token → Custom token**, con un solo permiso:
   **Account → Account Analytics → Read** (solo lectura), limitado a tu cuenta.
2. Guárdalo, junto con el ID de la cuenta, como variables de entorno de tu usuario (PowerShell; cierra y vuelve a
   abrir la terminal después):

   ```powershell
   [Environment]::SetEnvironmentVariable('CLOUDFLARE_ACCOUNT_ID', '<id de la cuenta>', 'User')
   [Environment]::SetEnvironmentVariable('CLOUDFLARE_STATS_TOKEN', '<token de solo lectura>', 'User')
   ```

   Es un token distinto del de publicación (`CLOUDFLARE_API_TOKEN` de GitHub Actions): este solo puede leer
   estadísticas.

## Comprobar el despliegue

1. Abre la URL en **Chrome o Edge de escritorio** (en Firefox, Safari o móviles verás
   el aviso de navegador no compatible).
2. En las herramientas de desarrollo (pestaña *Network*) comprueba que la respuesta
   del documento trae `Content-Security-Policy` y que la consola no muestra
   violaciones de CSP.
3. Prueba las Functions:
   `curl -H "Origin: https://flashnode.pages.dev" "https://flashnode.pages.dev/api/proxy?url=https%3A%2F%2Fmicropython.org%2Fpi%2Fv2%2Findex.json"`
   debe devolver JSON; una URL fuera de la lista blanca devuelve `url_not_allowed`.
4. Conecta una placa y graba el firmware del catálogo; abre el REPL.
5. Visita el sitio una vez con red y luego prueba sin conexión: el service worker
   debe servir la aplicación (el firmware ya usado queda en caché).

## Alternativa: Netlify

El repositorio incluye `netlify.toml` con las mismas cabeceras (y `public/_headers`,
que Netlify también reconoce). Conecta el repositorio en Netlify; la configuración de
compilación sale de `netlify.toml` (`base = "web"`, `command = "npm run build"`,
`publish = "dist"`, `NODE_VERSION = "22"`). Comprueba los límites del plan gratuito
en netlify.com. Vercel (plan *Hobby*, solo uso no comercial) también serviría, pero
no se incluye configuración para él.

## Notas de mantenimiento

* **Actualizar MicroPython**: cambia `file`, `version` y `sha256` en
  `firmware.sources.json` (el offset de cada chip lo comprueba un test).
* **Caché**: los archivos de `/assets/*` llevan hash en el nombre y se cachean un año;
  `/firmware/catalog.json` solo 5 minutos y `/sw.js` nunca (`no-cache`).
* **Service worker**: el nombre de la caché incluye la versión y un hash de los
  archivos; las versiones antiguas se borran al activar la nueva.
* La Ruta 2 (Wrangler) se probó contra una cuenta real de Cloudflare, y la Ruta 3 usa
  los mismos comandos. La Ruta 1 (Git) y Netlify no; en Netlify las Functions de `functions/` no funcionan (son de Cloudflare), así
  que Proyecto con releases, los paquetes `mip` y la IA de Z.ai/gratuita no estarán disponibles.
* Si una pestaña quedó abierta durante un despliegue, la app recarga sola una vez al no
  encontrar los archivos de la versión anterior.
