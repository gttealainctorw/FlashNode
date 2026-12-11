/** Robust JSON extraction for providers without native structured output. */

/** Removes `<think>…</think>` blocks (some Qwen/GLM/DeepSeek deployments leak reasoning into the content). */
export function stripThinking(text: string): string {
  let out = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  // Unterminated block (stream cut): drop everything after the opening tag.
  const open = out.search(/<think>/i);
  if (open >= 0) out = out.slice(0, open);
  return out;
}

/** Returns the contents of the first ```fenced``` block when the text has one, else the text unchanged. */
export function stripFences(text: string): string {
  const m = /```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```/.exec(text);
  return m && m[1] !== undefined ? m[1] : text;
}

/** End index (exclusive) of the balanced JSON object/array starting at `start`, or -1. Respects strings and escapes. */
export function balancedEnd(text: string, start: number): number {
  const open = text[start];
  if (open !== '{' && open !== '[') return -1;
  const stack: string[] = [];
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

export interface ExtractOptions {
  /** Accept top-level arrays too (default: objects only, which is what every task schema uses). */
  readonly allowArray?: boolean;
}

/**
 * Finds the first parseable JSON object in free text: strips reasoning blocks and code fences, tries the whole text,
 * then scans for balanced `{…}` candidates. Returns undefined when nothing parses.
 */
export function extractJson(text: string, opts: ExtractOptions = {}): unknown {
  const cleaned = stripThinking(text).trim();
  if (!cleaned) return undefined;
  const candidates = [cleaned];
  const fenced = stripFences(cleaned);
  if (fenced !== cleaned) candidates.unshift(fenced.trim());
  for (const c of candidates) {
    const whole = tryParse(c);
    if (whole !== undefined && isAccepted(whole, opts)) return whole;
  }
  for (const c of candidates) {
    for (let i = 0; i < c.length; i++) {
      const ch = c[i];
      if (ch !== '{' && !(opts.allowArray && ch === '[')) continue;
      const end = balancedEnd(c, i);
      if (end < 0) continue;
      const parsed = tryParse(c.slice(i, end));
      if (parsed !== undefined && isAccepted(parsed, opts)) return parsed;
      // Not valid JSON (e.g. a `{placeholder}` in prose): keep scanning after this opening brace.
    }
  }
  return undefined;
}

function isAccepted(v: unknown, opts: ExtractOptions): boolean {
  if (Array.isArray(v)) return opts.allowArray === true;
  return typeof v === 'object' && v !== null;
}

function tryParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    // Trailing commas are the most common LLM slip; one cheap repair attempt.
    try {
      return JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return undefined;
    }
  }
}
