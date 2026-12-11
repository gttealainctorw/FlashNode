/**
 * Registry of the task panels (the tabs of the right column). Each panel is one `.svelte` file that is
 * loaded on demand; owners edit only their own file. Adding a tab means adding one entry here.
 *
 *   Flash, Monitor, Settings ........ agent A (shell)
 *   Project, settings/AiSettings .... agent D
 *   Files, Test ..................... agent C
 *   Classroom, History .............. agent E
 */
import type { Component } from 'svelte';
import type { IconName } from '../design/icons';

export type PanelId = 'flash' | 'project' | 'files' | 'monitor' | 'test' | 'classroom' | 'history' | 'settings';

export interface PanelDef {
  readonly id: PanelId;
  /** Spanish slug used in the URL hash: `#/grabar`. */
  readonly slug: string;
  /** Other accepted slugs (English names, old names). */
  readonly aliases: readonly string[];
  readonly icon: IconName;
  /** i18n key of the tab label. */
  readonly labelKey: string;
  /** Lazy loader of the panel component. Panels take no props: they read the shared state modules. */
  readonly load: () => Promise<{ default: Component }>;
}

export const PANELS: readonly PanelDef[] = [
  { id: 'flash', slug: 'grabar', aliases: ['flash', 'grabar', 'write'], icon: 'flash', labelKey: 'tab.flash', load: () => import('./Flash.svelte') },
  { id: 'project', slug: 'proyecto', aliases: ['project', 'repo'], icon: 'project', labelKey: 'tab.project', load: () => import('./Project.svelte') },
  { id: 'files', slug: 'archivos', aliases: ['files'], icon: 'files', labelKey: 'tab.files', load: () => import('./Files.svelte') },
  { id: 'monitor', slug: 'monitor', aliases: ['serial', 'repl'], icon: 'monitor', labelKey: 'tab.monitor', load: () => import('./Monitor.svelte') },
  { id: 'test', slug: 'prueba', aliases: ['test', 'check'], icon: 'test', labelKey: 'tab.test', load: () => import('./Test.svelte') },
  { id: 'classroom', slug: 'aula', aliases: ['classroom', 'class', 'fleet'], icon: 'classroom', labelKey: 'tab.classroom', load: () => import('./Classroom.svelte') },
  { id: 'history', slug: 'historial', aliases: ['history', 'log'], icon: 'history', labelKey: 'tab.history', load: () => import('./History.svelte') },
  { id: 'settings', slug: 'ajustes', aliases: ['settings', 'config'], icon: 'settings', labelKey: 'tab.settings', load: () => import('./Settings.svelte') },
];

export const panelById = (id: PanelId): PanelDef => PANELS.find((p) => p.id === id)!;
