// Svelte 5 compiler options. TypeScript in components is handled natively by Svelte 5 (type annotations only).
export default {
  compilerOptions: {
    // Styles go to the shared stylesheet (never injected at runtime): required by the strict CSP.
    css: 'external',
  },
};
