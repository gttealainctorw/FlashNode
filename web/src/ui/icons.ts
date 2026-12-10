import { svg } from './dom';

/** Original line icons (24x24, stroke based). */
const PATHS = {
  bolt: ['M13 2 5 13.5h6L10 22l9-12.5h-6.2z'],
  chip: ['M7 7h10v10H7z', 'M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4'],
  check: ['m5 12.5 4.5 4.5L19 7.5'],
  warn: ['M12 4 2.8 19.5h18.4z', 'M12 10v4.5M12 17.2v.1'],
  error: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'm9 9 6 6M15 9l-6 6'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 11v5.5M12 7.8v.1'],
  copy: ['M8 8h11v12H8z', 'M5 16V4h11'],
  download: ['M12 4v11M7.5 10.5 12 15l4.5-4.5', 'M5 19.5h14'],
  upload: ['M12 15V4M7.5 8.5 12 4l4.5 4.5', 'M5 19.5h14'],
  sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4'],
  moon: ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'],
  globe: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9S14.5 18.4 12 21c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z'],
  plug: ['M9 3v5M15 3v5', 'M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0z', 'M12 17v4'],
  trash: ['M4.5 7h15', 'M9 7V4h6v3', 'm6.5 7 1 13h9l1-13'],
  terminal: ['M3.5 5h17v14h-17z', 'm7 9.5 3 2.5-3 2.5M12.5 15h4'],
  shield: ['M12 3 5 6v5.5c0 4.5 3 8 7 9.5 4-1.5 7-5 7-9.5V6z', 'm9 12 2.2 2.2L15.5 10'],
  plus: ['M12 5v14M5 12h14'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v4h4'],
  folder: ['M3.5 6.5h6l2 2.5h9v10h-17z'],
  github: ['M9 19c-4 1.2-4-2-6-2.5M15 21v-3.2c0-1 .1-1.5-.5-2.1 2.8-.3 5.5-1.4 5.5-6a4.7 4.7 0 0 0-1.3-3.3 4.4 4.4 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12 12 0 0 0-6.2 0C6.5 2.8 5.400 3.100 5.400 3.100a4.400 4.400 0 0 0-.1 3.200A4.700 4.700 0 0 0 4 9.600c0 4.600 2.700 5.700 5.500 6-.6.600-.6 1.200-.5 2.100V21'],
  reset: ['M4 12a8 8 0 1 0 2.5-5.800', 'M4 4v4.500h4.500'],
  send: ['m4 12 16-8-5.500 16-3-6.500z'],
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, extraClass = ''): SVGElement {
  return svg(
    'svg',
    {
      class: ('icon ' + extraClass).trim(),
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    ...PATHS[name].map((d) => svg('path', { d })),
  );
}

/** Original FlashNode mark: a microcontroller package with a lightning bolt. */
export function logo(): SVGElement {
  return svg(
    'svg',
    { class: 'logo', viewBox: '0 0 32 32', 'aria-hidden': 'true', focusable: 'false' },
    svg('rect', { x: 7, y: 7, width: 18, height: 18, rx: 4.5, class: 'logo-body' }),
    svg('path', { d: 'M11.5 3.5v3.5M16 3.5v3.5M20.5 3.5v3.5M11.5 25v3.500M16 25v3.500M20.5 25v3.500M3.500 11.500H7M3.500 16H7M3.500 20.500H7M25 11.500h3.500M25 16h3.500M25 20.500h3.500', class: 'logo-pins' }),
    svg('path', { d: 'M17.600 10.200 12.200 17.300h3.300l-1 4.500 5.400-7.200h-3.300z', class: 'logo-bolt' }),
  );
}
