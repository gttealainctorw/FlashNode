import { describe, expect, it } from 'vitest';
import { RECIPE_SCHEMA, validateRecipe } from '../../lib/fleet';
import { blankDraft, draftFromRecipe, draftToObject, fieldErrors } from './draft';

describe('recipe draft', () => {
  it('a blank draft is not valid and names the empty fields', () => {
    const r = validateRecipe(draftToObject(blankDraft('esp32s3-micropython-1.24.0')));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(fieldErrors(r.issues).has('name')).toBe(true);
  });

  it('builds a valid catalog recipe and round-trips through the draft', () => {
    const d = blankDraft('esp32s3-micropython-1.24.0');
    d.name = 'Taller 1';
    d.chips = ['ESP32-S3'];
    d.test = true;
    d.sda = '8';
    d.scl = '9';
    const r = validateRecipe(draftToObject(d));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.recipe.schema).toBe(RECIPE_SCHEMA);
    const back = draftFromRecipe(r.recipe);
    expect(back.name).toBe('Taller 1');
    expect(back.sda).toBe('8');
    expect(validateRecipe(draftToObject(back)).ok).toBe(true);
  });

  it('maps problems to the field paths', () => {
    const d = blankDraft();
    d.name = 'x';
    d.kind = 'url';
    d.url = 'http://insecure.example/fw.bin';
    d.sha256 = 'nope';
    const r = validateRecipe(draftToObject(d));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const errors = fieldErrors(r.issues);
    expect(errors.get('firmware.url')?.code).toBe('not_https');
    expect(errors.get('firmware.sha256')?.code).toBe('bad_sha256');
  });

  it('keeps part offsets as the text the person typed', () => {
    const d = blankDraft();
    d.name = 'Piezas';
    d.kind = 'parts';
    d.parts = [{ offset: '0x10000', url: 'https://github.com/a/b/releases/download/v1/app.bin', sha256: 'a'.repeat(64) }];
    const r = validateRecipe(draftToObject(d));
    expect(r.ok).toBe(true);
    if (r.ok && 'parts' in r.recipe.firmware) expect(r.recipe.firmware.parts[0]!.offset).toBe(0x10000);
  });
});
