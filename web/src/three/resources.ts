// Tracks GPU resources so that dispose() really frees everything.
export interface Disposable {
  dispose(): void;
}

export class Resources {
  private items = new Set<Disposable>();

  track<T extends Disposable>(item: T): T {
    this.items.add(item);
    return item;
  }

  release(item: Disposable): void {
    if (this.items.delete(item)) item.dispose();
  }

  get size(): number {
    return this.items.size;
  }

  dispose(): void {
    for (const item of this.items) {
      try {
        item.dispose();
      } catch {
        /* keep disposing the rest */
      }
    }
    this.items.clear();
  }
}
