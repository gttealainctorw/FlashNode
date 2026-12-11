/** `narrow` is true at tablet / phone widths (<= 900px): the shell stacks the stage on top and moves tabs to the bottom. */
const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 900px)') : undefined;
let narrow = $state(query?.matches ?? false);
query?.addEventListener('change', (e) => {
  narrow = e.matches;
});

export const media = {
  get narrow(): boolean {
    return narrow;
  },
};
