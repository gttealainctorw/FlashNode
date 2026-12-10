# Despliegue de FlashNode Web (hosting gratuito)

FlashNode Web es un sitio **estático** (HTML, JS, CSS e imágenes de firmware): no
necesita servidor ni base de datos. El destino recomendado es **Cloudflare Pages**.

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

* Para **ESP32** y **ESP32-C3** el hash está fijado en `firmware.sources.json`.
* Para **ESP32-S2** y **ESP32-S3** aún no hay hash fijado: la primera descarga
  registra el hash en `firmware.lock.json` (*trust on first use*) y avisa con un
  mensaje grande. **Compara ese hash con otra fuente, fíjalo en
  `firmware.sources.json` y sube `firmware.lock.json` al repositorio** para que las
  siguientes compilaciones lo verifiquen.
* Si el SHA-256 no coincide, el build **falla** a propósito (la imagen se borra).
* Si el servidor de compilación no tiene red, el build **no falla**: el catálogo solo
  lista las imágenes presentes y la web muestra las demás como «No incluida en esta
  versión: usa Firmware propio».

## Ruta 1: integración con Git (recomendada)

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

`wrangler.toml` ya define `name = "flashnode"` y `pages_build_output_dir = "dist"`.
Si no tienes red o no quieres descargar el firmware, usa `npm run build:offline`
(el catálogo saldrá vacío y solo funcionará «Firmware propio»).

## Comprobar el despliegue

1. Abre la URL en **Chrome o Edge de escritorio** (en Firefox, Safari o móviles verás
   el aviso de navegador no compatible).
2. En las herramientas de desarrollo (pestaña *Network*) comprueba que la respuesta
   del documento trae `Content-Security-Policy` y que la consola no muestra
   violaciones de CSP.
3. Conecta una placa y graba el firmware del catálogo; abre el REPL.
4. Visita el sitio una vez con red y luego prueba sin conexión: el service worker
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
* Estas guías no se han probado contra una cuenta real de Cloudflare ni Netlify desde
  este entorno; revisa la documentación vigente si algún paso de sus paneles cambió.
