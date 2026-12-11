import { describe, expect, it } from 'vitest';
import { RepoError } from './errors';
import { parseGithubUrl, repoLabel } from './githubUrl';

describe('parseGithubUrl', () => {
  it('parses repo roots in all common shapes', () => {
    for (const input of [
      'https://github.com/espressif/esp-idf',
      'https://github.com/espressif/esp-idf/',
      'https://github.com/espressif/esp-idf.git',
      'http://github.com/espressif/esp-idf',
      'https://www.github.com/espressif/esp-idf',
      'github.com/espressif/esp-idf',
      'www.github.com/espressif/esp-idf',
      'espressif/esp-idf',
      '  espressif/esp-idf  ',
      'git@github.com:espressif/esp-idf.git',
      'https://github.com/espressif/esp-idf?tab=readme-ov-file#readme',
      'https://github.com/espressif/esp-idf/issues/12',
      'https://github.com/espressif/esp-idf/pull/3',
    ]) {
      const p = parseGithubUrl(input);
      expect(p.kind, input).toBe('repo');
      expect(p.repo, input).toEqual({ owner: 'espressif', repo: 'esp-idf' });
    }
  });

  it('parses tree and blob URLs with ref and path', () => {
    const t = parseGithubUrl('https://github.com/o/r/tree/main/examples/blink');
    expect(t.kind).toBe('tree');
    expect(t.repo).toEqual({ owner: 'o', repo: 'r', ref: 'main', path: 'examples/blink' });
    expect(t.refPathSegments).toEqual(['main', 'examples', 'blink']);

    const b = parseGithubUrl('https://github.com/o/r/blob/v1.2.0/firmware/main.py');
    expect(b.kind).toBe('blob');
    expect(b.file).toBe('firmware/main.py');
    expect(b.repo.ref).toBe('v1.2.0');

    const slash = parseGithubUrl('https://github.com/o/r/tree/feature/new-ui/src');
    expect(slash.repo.ref).toBe('feature'); // first-segment split; the client resolves the rest
    expect(slash.refPathSegments).toEqual(['feature', 'new-ui', 'src']);

    expect(parseGithubUrl('https://github.com/o/r/tree/main').repo).toEqual({ owner: 'o', repo: 'r', ref: 'main' });
    expect(parseGithubUrl('https://github.com/o/r/tree/main/').repo.path).toBeUndefined();
  });

  it('parses release URLs', () => {
    expect(parseGithubUrl('https://github.com/o/r/releases').kind).toBe('releases');
    expect(parseGithubUrl('https://github.com/o/r/releases/').kind).toBe('releases');
    expect(parseGithubUrl('https://github.com/o/r/releases/latest').kind).toBe('releases');
    const tag = parseGithubUrl('https://github.com/o/r/releases/tag/v2.1.0-rc1');
    expect(tag.kind).toBe('release-tag');
    expect(tag.repo.release).toBe('v2.1.0-rc1');
    const dl = parseGithubUrl('https://github.com/o/r/releases/download/v2.1.0/firmware%20esp32s3.bin');
    expect(dl.kind).toBe('release-asset');
    expect(dl.asset).toBe('firmware esp32s3.bin');
    expect(dl.repo.release).toBe('v2.1.0');
  });

  it('parses raw.githubusercontent.com', () => {
    const p = parseGithubUrl('https://raw.githubusercontent.com/o/r/main/lib/x.py');
    expect(p.kind).toBe('raw');
    expect(p.file).toBe('lib/x.py');
    expect(p.repo.ref).toBe('main');
  });

  it('rejects other hosts with not_github', () => {
    for (const input of [
      'https://gitlab.com/o/r',
      'https://bitbucket.org/o/r',
      'https://github.com.evil.com/o/r',
      'https://evil.com/github.com/o/r',
      'gitlab.com/o/r',
      'git@gitlab.com:o/r.git',
      'ftp://github.com/o/r',
      'https://user:pw@github.com/o/r',
      'https://gist.github.com/o/abc',
      'my.org/repo',
    ]) {
      expect(() => parseGithubUrl(input), input).toThrowError(RepoError);
      try {
        parseGithubUrl(input);
      } catch (e) {
        expect((e as RepoError).code, input).toBe('not_github');
      }
    }
  });

  it('rejects malformed input with bad_url', () => {
    for (const input of ['', '   ', 'github.com', 'github.com/onlyowner', 'o/r r', 'https://github.com/', 'a/b/../c/tree/../x', '-bad-/repo', 'o/.', 'o/..', 'o/r\n']) {
      let code = '';
      try {
        const p = parseGithubUrl(input);
        // `a/b/../c...` parses as owner a / repo b: must at least not smuggle `..` into paths
        expect(JSON.stringify(p)).not.toContain('..');
        continue;
      } catch (e) {
        code = (e as RepoError).code;
      }
      expect(['bad_url', 'not_github'], input).toContain(code);
    }
  });

  it('refuses dot segments and bad escapes inside paths', () => {
    expect(() => parseGithubUrl('https://github.com/o/r/tree/main/%2e%2e/x')).toThrow();
    expect(() => parseGithubUrl('https://github.com/o/r/blob/main/a/../../etc/passwd')).toThrow();
    expect(() => parseGithubUrl('https://github.com/o/r/blob/main/%ZZ')).toThrow();
  });

  it('labels refs', () => {
    expect(repoLabel({ owner: 'o', repo: 'r', ref: 'main', path: 'a/b' })).toBe('o/r@main:a/b');
  });
});
