/**
 * The recipe editor works on a "draft" made only of strings (what the inputs hold). `draftToObject` turns it into the
 * plain object the strict validator (`validateRecipe`) understands, leaving out empty optional fields, and
 * `fieldErrors` maps validator issues back to the field that caused them.
 */
import { formatOffset } from '../../lib/offsets';
import { RECIPE_SCHEMA, type Recipe, type RecipeIssue } from '../../lib/fleet';

export type FirmwareKind = 'catalog' | 'url' | 'github' | 'parts';

export interface DraftPart {
  offset: string;
  url: string;
  sha256: string;
}
export interface DraftFile {
  devicePath: string;
  url: string;
  sha256: string;
}

export interface Draft {
  name: string;
  description: string;
  author: string;
  kind: FirmwareKind;
  catalogId: string;
  url: string;
  sha256: string;
  ghOwner: string;
  ghRepo: string;
  ghTag: string;
  ghAsset: string;
  parts: DraftPart[];
  chips: string[];
  erase: boolean;
  files: DraftFile[];
  wifi: boolean;
  test: boolean;
  sda: string;
  scl: string;
  led: string;
  notes: string;
}

export function blankDraft(catalogId = ''): Draft {
  return {
    name: '',
    description: '',
    author: '',
    kind: 'catalog',
    catalogId,
    url: '',
    sha256: '',
    ghOwner: '',
    ghRepo: '',
    ghTag: '',
    ghAsset: '',
    parts: [{ offset: '', url: '', sha256: '' }],
    chips: [],
    erase: false,
    files: [],
    wifi: false,
    test: false,
    sda: '',
    scl: '',
    led: '',
    notes: '',
  };
}

export function draftFromRecipe(recipe: Recipe): Draft {
  const d = blankDraft();
  d.name = recipe.name;
  d.description = recipe.description ?? '';
  d.author = recipe.author ?? '';
  const fw = recipe.firmware;
  if ('catalog' in fw) {
    d.kind = 'catalog';
    d.catalogId = fw.catalog;
  } else if ('url' in fw) {
    d.kind = 'url';
    d.url = fw.url;
    d.sha256 = fw.sha256;
  } else if ('github' in fw) {
    d.kind = 'github';
    d.ghOwner = fw.github.owner;
    d.ghRepo = fw.github.repo;
    d.ghTag = fw.github.tag;
    d.ghAsset = fw.github.asset;
    d.sha256 = fw.sha256;
  } else {
    d.kind = 'parts';
    d.parts = fw.parts.map((p) => ({ offset: formatOffset(p.offset), url: p.url, sha256: p.sha256 }));
  }
  d.chips = [...(recipe.chips ?? [])];
  d.erase = recipe.erase === true;
  d.files = (recipe.files ?? []).map((f) => ({ devicePath: f.devicePath, url: f.url, sha256: f.sha256 }));
  d.wifi = recipe.wifi === 'ask';
  d.test = recipe.test?.enabled === true;
  d.sda = recipe.test?.i2c ? String(recipe.test.i2c.sda) : '';
  d.scl = recipe.test?.i2c ? String(recipe.test.i2c.scl) : '';
  d.led = recipe.test?.led !== undefined ? String(recipe.test.led) : '';
  d.notes = recipe.notes ?? '';
  return d;
}

const text = (v: string): string => v.trim();

/** Plain object for `validateRecipe`. Numbers that are not numbers are passed on as strings so the validator names them. */
export function draftToObject(d: Draft): Record<string, unknown> {
  const out: Record<string, unknown> = { schema: RECIPE_SCHEMA, name: text(d.name) };
  if (text(d.description)) out['description'] = text(d.description);
  if (text(d.author)) out['author'] = text(d.author);
  if (d.kind === 'catalog') out['firmware'] = { catalog: text(d.catalogId) };
  else if (d.kind === 'url') out['firmware'] = { url: text(d.url), sha256: text(d.sha256) };
  else if (d.kind === 'github') out['firmware'] = { github: { owner: text(d.ghOwner), repo: text(d.ghRepo), tag: text(d.ghTag), asset: text(d.ghAsset) }, sha256: text(d.sha256) };
  else out['firmware'] = { parts: d.parts.map((p) => ({ offset: text(p.offset), url: text(p.url), sha256: text(p.sha256) })) };
  if (d.chips.length > 0) out['chips'] = [...d.chips];
  if (d.erase) out['erase'] = true;
  if (d.files.length > 0) out['files'] = d.files.map((f) => ({ devicePath: text(f.devicePath), url: text(f.url), sha256: text(f.sha256) }));
  if (d.wifi) out['wifi'] = 'ask';
  if (d.test) {
    const test: Record<string, unknown> = { enabled: true };
    const pin = (v: string): number | string => (/^\d+$/.test(text(v)) ? Number(text(v)) : text(v));
    if (text(d.sda) || text(d.scl)) test['i2c'] = { sda: pin(d.sda), scl: pin(d.scl) };
    if (text(d.led)) test['led'] = pin(d.led);
    out['test'] = test;
  }
  if (text(d.notes)) out['notes'] = text(d.notes);
  return out;
}

/** First issue for each exact path, plus the issues of its children under the same key (`files[0]` -> `files[0].url`). */
export function fieldErrors(issues: readonly RecipeIssue[]): Map<string, RecipeIssue> {
  const map = new Map<string, RecipeIssue>();
  for (const issue of issues) if (!map.has(issue.path)) map.set(issue.path, issue);
  return map;
}
