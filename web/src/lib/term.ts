/**
 * Tiny terminal model for the serial monitor. Serial output is untrusted: it is reduced to plain text
 * (ANSI colour/cursor sequences are interpreted or dropped, control characters ignored) and is only ever
 * shown through `textContent`.
 */
export class TermBuffer {
  private lines: string[] = [''];
  private col = 0;
  private pending = '';

  constructor(private readonly maxLines = 2000) {}

  write(chunk: string): void {
    const text = this.pending + chunk;
    this.pending = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (ch === '\x1b') {
        const consumed = this.escape(text, i);
        if (consumed < 0) {
          this.pending = text.slice(i); // incomplete sequence: wait for the next chunk
          break;
        }
        i += consumed;
        continue;
      }
      this.put(ch);
    }
    if (this.lines.length > this.maxLines) this.lines.splice(0, this.lines.length - this.maxLines);
  }

  /** Handles an escape sequence starting at `start`; returns characters consumed after ESC, or -1 if incomplete. */
  private escape(text: string, start: number): number {
    if (start + 1 >= text.length) return -1;
    if (text[start + 1] !== '[') return 1; // lone ESC + char: drop both
    let j = start + 2;
    while (j < text.length && /[0-?]/.test(text[j]!)) j++;
    while (j < text.length && /[ -/]/.test(text[j]!)) j++;
    if (j >= text.length) return -1;
    const final = text[j]!;
    const params = text.slice(start + 2, j).replace(/[^0-9;]/g, '');
    const n = Math.max(1, parseInt(params.split(';')[0] || '1', 10) || 1);
    const cur = this.lines.length - 1;
    if (final === 'K') {
      const mode = params === '' ? 0 : parseInt(params, 10);
      if (mode === 0) this.lines[cur] = this.lines[cur]!.slice(0, this.col);
      else if (mode === 2) this.lines[cur] = '';
    } else if (final === 'D') {
      this.col = Math.max(0, this.col - n);
    } else if (final === 'C') {
      this.col = Math.min(this.lines[cur]!.length, this.col + n);
    }
    return j - start;
  }

  private put(ch: string): void {
    const cur = this.lines.length - 1;
    if (ch === '\n') {
      this.lines.push('');
      this.col = 0;
    } else if (ch === '\r') {
      this.col = 0;
    } else if (ch === '\b' || ch === '\x7f') {
      this.col = Math.max(0, this.col - 1);
    } else if (ch === '\t') {
      for (let k = 0; k < 4; k++) this.put(' ');
    } else if (ch >= ' ') {
      const line = this.lines[cur]!;
      this.lines[cur] = line.slice(0, this.col) + ch + line.slice(this.col + 1);
      this.col++;
    }
    // other control characters are ignored
  }

  clear(): void {
    this.lines = [''];
    this.col = 0;
    this.pending = '';
  }

  text(): string {
    return this.lines.join('\n');
  }
}
