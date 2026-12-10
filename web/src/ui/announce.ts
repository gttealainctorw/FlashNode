/** Polite ARIA live region for status changes (progress milestones, results). */
let region: HTMLElement | null = null;

export function mountLiveRegion(parent: HTMLElement): void {
  region = document.createElement('div');
  region.className = 'visually-hidden';
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  parent.append(region);
}

export function announce(message: string): void {
  if (region) region.textContent = message;
}
