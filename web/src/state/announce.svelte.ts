/** Text for the shell's polite live region (screen readers). Identical messages are re-announced. */
let message = $state('');
let flip = false;

export const announcer = {
  get message(): string {
    return message;
  },
  say(text: string): void {
    // A trailing zero-width space makes repeated messages count as a change.
    flip = !flip;
    message = text + (flip ? '' : '\u200b');
  },
};
