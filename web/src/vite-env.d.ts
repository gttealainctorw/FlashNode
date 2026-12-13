/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

/** The original `style-mod`, reached by src/lib/editor/styleMod.ts through a Vite alias (see vite.config.ts). */
declare module 'style-mod-upstream' {
  export { StyleModule } from 'style-mod';
}
