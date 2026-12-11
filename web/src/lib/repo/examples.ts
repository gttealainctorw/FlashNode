/**
 * Public repositories offered as shortcuts in the Project panel. All of them were checked to exist (GitHub API,
 * read-only) when this list was written; the panel still copes with any of them going away.
 */
export interface RepoExample {
  readonly id: string;
  /** What gets typed in the URL field. */
  readonly url: string;
  /** What the example shows off; resolved with `t(`project.example.${id}`)`. */
  readonly kind: 'release' | 'micropython' | 'compile';
}

export const REPO_EXAMPLES: readonly RepoExample[] = [
  { id: 'tasmota', url: 'https://github.com/arendst/Tasmota', kind: 'release' },
  { id: 'webserver', url: 'https://github.com/RuiSantosdotme/ESP-MicroPython/tree/master/code/WiFi/Web_Server_Output', kind: 'micropython' },
  { id: 'idf-hello', url: 'https://github.com/espressif/esp-idf/tree/master/examples/get-started/hello_world', kind: 'compile' },
];

/** `owner/repo[@ref][/path]` (the `?repo=` deep-link form) or any GitHub URL -> something `parseGithubUrl` accepts. */
export function specToUrl(spec: string): string {
  const s = spec.trim();
  if (/^(https?:)?\/\//i.test(s) || /^git@/i.test(s) || /^(www\.)?github\.com\//i.test(s) || /^raw\.githubusercontent\.com\//i.test(s)) return s;
  const m = /^([^/@\s]+)\/([^/@\s]+)(?:@([^/\s]+))?(?:\/(.+))?$/.exec(s);
  if (!m) return s;
  const [, owner, repo, ref, path] = m;
  if (!ref && !path) return `${owner}/${repo}`;
  return `https://github.com/${owner}/${repo}/tree/${ref ?? 'HEAD'}${path ? '/' + path : ''}`;
}
