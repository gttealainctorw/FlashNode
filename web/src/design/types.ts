import type { IconName } from './icons';

export interface SelectOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

export interface SegmentOption<T extends string | number = string | number> {
  value: T;
  label: string;
  icon?: IconName;
  disabled?: boolean;
}

export interface TabItem {
  id: string;
  label: string;
  icon?: IconName;
  /** Small text on the tab (count, "pronto"...). */
  badge?: string;
  disabled?: boolean;
}

export type Tone = 'neutral' | 'ok' | 'err' | 'info' | 'warn' | 'accent';
