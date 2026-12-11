/**
 * Promise-based confirm / prompt dialogs for the Files panel. One `DialogHost.svelte` renders whatever is pending,
 * so every destructive action (delete, overwrite, rename) goes through the same accessible modal.
 */
export interface ConfirmRequest {
  readonly kind: 'confirm';
  readonly title: string;
  readonly body: string;
  /** Extra monospace lines (paths, file names). */
  readonly items?: readonly string[];
  readonly confirmLabel: string;
  readonly danger?: boolean;
}

export interface PromptRequest {
  readonly kind: 'prompt';
  readonly title: string;
  readonly body?: string;
  readonly label: string;
  readonly initial: string;
  readonly confirmLabel: string;
  /** Returns an error text (already translated) or undefined when the value is acceptable. */
  readonly validate?: (value: string) => string | undefined;
}

export type DialogRequest = ConfirmRequest | PromptRequest;

interface Pending {
  readonly request: DialogRequest;
  readonly resolve: (value: string | boolean | undefined) => void;
}

let current = $state<Pending | undefined>(undefined);

export const dialogs = {
  get pending(): DialogRequest | undefined {
    return current?.request;
  },
  confirm(request: Omit<ConfirmRequest, 'kind'>): Promise<boolean> {
    return new Promise((resolve) => {
      current?.resolve(false);
      current = { request: { kind: 'confirm', ...request }, resolve: (v) => resolve(v === true) };
    });
  },
  prompt(request: Omit<PromptRequest, 'kind'>): Promise<string | undefined> {
    return new Promise((resolve) => {
      current?.resolve(undefined);
      current = { request: { kind: 'prompt', ...request }, resolve: (v) => resolve(typeof v === 'string' ? v : undefined) };
    });
  },
  /** Called by the host when the user answers (or closes the dialog). */
  settle(value: string | boolean | undefined): void {
    const p = current;
    current = undefined;
    p?.resolve(value);
  },
};
