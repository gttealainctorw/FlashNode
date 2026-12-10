/* Runs before first paint (same-origin script, allowed by the CSP) to avoid a theme / language flash. */
(function () {
  try {
    var theme = localStorage.getItem('flashnode.theme');
    if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
    var lang = localStorage.getItem('flashnode.lang');
    if (lang !== 'es' && lang !== 'en') lang = /^es/i.test(navigator.language || '') ? 'es' : 'en';
    document.documentElement.setAttribute('lang', lang);
  } catch (e) {
    /* storage unavailable: keep defaults */
  }
})();
