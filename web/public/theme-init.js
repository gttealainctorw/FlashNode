/* Runs before first paint (same-origin script, allowed by the CSP) to avoid a theme / language flash.
   Theme: solder-mask dark by default; "system" follows the OS; an explicit choice is stored. */
(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem('flashnode.theme');
    var resolved = 'dark';
    if (theme === 'light' || theme === 'dark') resolved = theme;
    else if (theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches) resolved = 'light';
    root.setAttribute('data-theme', resolved);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'light' ? '#E8E7E3' : '#1D2227');
    var lang = localStorage.getItem('flashnode.lang');
    if (lang !== 'es' && lang !== 'en') {
      var q = /[?&]lang=(es|en)\b/.exec(location.search);
      lang = q ? q[1] : /^en/i.test(navigator.language || '') ? 'en' : 'es';
    }
    root.setAttribute('lang', lang);
  } catch (e) {
    /* storage unavailable: keep defaults */
  }
})();
