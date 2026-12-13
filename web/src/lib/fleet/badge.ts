/**
 * "Flashear con FlashNode" badge for READMEs: a 20 px high flat badge in the FlashNode palette (dark solder mask +
 * orange, or light datasheet paper + ink + orange), and generators for the Markdown / HTML / reStructuredText snippets that
 * link it to `?repo=` or `?recipe=` deep links.
 *
 * `public/badge.svg` and `public/badge-light.svg` are the output of {@link badgeSvg} with the default options
 * (a test keeps them in sync), so the generator and the static files can never drift apart.
 */
import { buildDemoLink, buildRecipeUrlLink, buildRepoLink, normalizeBase, DEFAULT_BASE_URL, type RepoLinkSpec } from './share';
import { escapeXml, num } from './xml';

export type BadgeTheme = 'dark' | 'light';
export type BadgeLang = 'es' | 'en';

interface BadgePalette {
  readonly iconBg: string;
  readonly iconFg: string;
  readonly textBg: string;
  readonly text: string;
  readonly border: string;
}

/** Colours from the FlashNode design tokens (src/design/tokens.css, 3.2 solder-mask themes). */
export const BADGE_PALETTES: Readonly<Record<BadgeTheme, BadgePalette>> = {
  dark: { iconBg: '#1D2227', iconFg: '#FF6A2A', textBg: '#272D34', text: '#F3F5F6', border: '#3F4750' },
  light: { iconBg: '#E24600', iconFg: '#F5F4F0', textBg: '#F5F4F0', text: '#141414', border: '#D0CEC7' },
};

export const BADGE_LABELS: Readonly<Record<BadgeLang, string>> = {
  es: 'Flashear con FlashNode',
  en: 'Flash with FlashNode',
};

export const BADGE_HEIGHT = 20;
const ICON_WIDTH = 22;
const TEXT_PAD = 6;
const FONT = "Verdana,Geneva,'DejaVu Sans',sans-serif";
/** Width of the text at 11 px, tuned for Verdana; `textLength` makes other fonts match it. */
const AVG_CHAR = 5.8;

export interface BadgeOptions {
  readonly theme?: BadgeTheme;
  readonly lang?: BadgeLang;
  /** Custom text (escaped); defaults to the translated "Flash with FlashNode". */
  readonly label?: string;
}

/** The badge as an SVG string (20 px high, `shape-rendering` crisp for the box, text sized with `textLength`). */
export function badgeSvg(options: BadgeOptions = {}): string {
  const p = BADGE_PALETTES[options.theme ?? 'dark'];
  const label = (options.label ?? BADGE_LABELS[options.lang ?? 'es']).replace(/\s+/g, ' ').trim().slice(0, 60) || BADGE_LABELS.es;
  const textLen = Math.round(label.length * AVG_CHAR);
  const width = ICON_WIDTH + TEXT_PAD * 2 + textLen;
  const name = escapeXml(label);
  const h = BADGE_HEIGHT;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}" role="img" aria-label="${name}">` +
    `<title>${name}</title>` +
    `<clipPath id="r"><rect width="${width}" height="${h}" rx="3"/></clipPath>` +
    `<g clip-path="url(#r)" shape-rendering="crispEdges">` +
    `<rect width="${ICON_WIDTH}" height="${h}" fill="${p.iconBg}"/>` +
    `<rect x="${ICON_WIDTH}" width="${width - ICON_WIDTH}" height="${h}" fill="${p.textBg}"/>` +
    `</g>` +
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${h - 1}" rx="2.5" fill="none" stroke="${p.border}"/>` +
    `<path fill="${p.iconFg}" d="M12.6 3.5 7.4 10.9h3.2L9.4 16.5l5.2-7.4h-3.3z"/>` +
    `<text x="${num(ICON_WIDTH + TEXT_PAD)}" y="14" fill="${p.text}" font-family="${FONT}" font-size="11" text-rendering="geometricPrecision" textLength="${textLen}" lengthAdjust="spacingAndGlyphs">${name}</text>` +
    `</svg>\n`
  );
}

// -------------------------------------------------------------------------------------------------
// Snippets
// -------------------------------------------------------------------------------------------------

/** What the badge opens. */
export type BadgeTarget =
  | { readonly repo: string | RepoLinkSpec }
  | { readonly recipeUrl: string }
  | { readonly demo: string };

export interface BadgeSnippetOptions {
  /** Where FlashNode is hosted. Default https://flashnode.pages.dev. Must be an http(s) URL. */
  readonly base?: string;
  readonly lang?: BadgeLang;
  /** Alt text; defaults to the badge label. */
  readonly alt?: string;
}

export interface BadgeSnippets {
  /** Deep link the badge points to. */
  readonly link: string;
  /** URL of the dark badge image and of the light one. */
  readonly imageUrl: string;
  readonly imageUrlLight: string;
  readonly markdown: string;
  /** `<a><img></a>` with the dark badge. */
  readonly html: string;
  /** `<a><picture>` using the light badge on light pages and the dark one on dark pages (GitHub honours this). */
  readonly htmlThemed: string;
  readonly rst: string;
}

/** The deep link for a target; undefined when the target is invalid (bad repo name, non-https recipe URL...). */
export function badgeLink(target: BadgeTarget, base?: string): string | undefined {
  if ('repo' in target) {
    if (typeof target.repo === 'string') {
      const m = /^([^/\s]+)\/([^/\s]+)$/.exec(target.repo.trim());
      return m ? buildRepoLink({ owner: m[1]!, repo: m[2]! }, base) : undefined;
    }
    return buildRepoLink(target.repo, base);
  }
  if ('recipeUrl' in target) return buildRecipeUrlLink(target.recipeUrl, base);
  return buildDemoLink(target.demo, base);
}

const mdAlt = (s: string): string => s.replace(/[\\[\]]/g, '\\$&').replace(/\s+/g, ' ');
/** Makes a URL safe inside Markdown/RST: no spaces, parentheses or angle brackets. */
const safeUrl = (u: string): string => u.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, '%22');

/** Markdown, HTML and reStructuredText for the README of a repo (or a recipe, or a demo). Undefined for invalid targets. */
export function badgeSnippets(target: BadgeTarget, options: BadgeSnippetOptions = {}): BadgeSnippets | undefined {
  const base = normalizeBase(options.base) ?? `${DEFAULT_BASE_URL}/`;
  const link = badgeLink(target, base);
  if (!link) return undefined;
  const alt = (options.alt ?? BADGE_LABELS[options.lang ?? 'es']).replace(/\s+/g, ' ').trim().slice(0, 100) || BADGE_LABELS.es;
  const imageUrl = `${base}badge.svg`;
  const imageUrlLight = `${base}badge-light.svg`;
  const href = safeUrl(link);
  const h = (s: string): string => escapeXml(s);
  return {
    link,
    imageUrl,
    imageUrlLight,
    markdown: `[![${mdAlt(alt)}](${safeUrl(imageUrl)})](${href})`,
    html: `<a href="${h(href)}"><img src="${h(imageUrl)}" alt="${h(alt)}" height="20"></a>`,
    htmlThemed:
      `<a href="${h(href)}"><picture>` +
      `<source media="(prefers-color-scheme: dark)" srcset="${h(imageUrl)}">` +
      `<source media="(prefers-color-scheme: light)" srcset="${h(imageUrlLight)}">` +
      `<img src="${h(imageUrl)}" alt="${h(alt)}" height="20"></picture></a>`,
    rst: `.. image:: ${safeUrl(imageUrl)}\n   :target: ${href}\n   :alt: ${alt.replace(/[\r\n]/g, ' ')}\n   :height: 20px`,
  };
}
