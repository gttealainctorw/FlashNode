import {
  addEmptyRow,
  addFiles,
  clearRows,
  removeRow,
  selectCatalog,
  setRowFile,
  setRowOffset,
  setSource,
} from '../actions';
import type { CatalogEntry } from '../catalog';
import { t } from '../i18n';
import { suggestedOffsets, type PartKind, type Severity } from '../lib/image';
import { formatBytes, formatOffset } from '../lib/offsets';
import { on, state, type CustomRow } from '../store';
import { clear, h, setVar } from './dom';
import { collectDropped, fromFileList } from './drop';
import { issueText, kindText, problemText } from './format';
import { icon, type IconName } from './icons';

const SEVERITY_ICON: Record<Severity, IconName> = { error: 'error', warning: 'warn', info: 'info' };

/** Step 2: choose firmware (MicroPython catalog or custom files) and review the validation report. */
export function mountFirmware(root: HTMLElement): void {
  const head = h('div', { class: 'card-head' });
  const body = h('div', { class: 'panel-body' });
  const catalogPanel = h('div', { class: 'panel' });
  const customPanel = h('div', { class: 'panel' });
  const rowsHost = h('ul', { class: 'rows' });
  const noticesHost = h('div', { class: 'notices', role: 'status' });
  const reportHost = h('div', { class: 'report', 'aria-live': 'polite' });
  body.append(catalogPanel, customPanel);
  root.append(head, body, reportHost);

  const seg: Record<'catalog' | 'custom', HTMLInputElement> = {} as Record<'catalog' | 'custom', HTMLInputElement>;

  /** Built once per language so keyboard focus on the radios survives state changes. */
  const buildHead = (): void => {
    clear(head);
    const radio = (value: 'catalog' | 'custom', label: string): HTMLElement => {
      const input = h('input', { type: 'radio', name: 'fw-source', value, class: 'seg-input', onchange: () => setSource(value) });
      seg[value] = input;
      return h('label', { class: 'seg' }, input, h('span', { class: 'seg-label' }, label));
    };
    head.append(
      h('h2', { class: 'card-title' }, h('span', { class: 'num', 'aria-hidden': 'true' }, '2'), t('firmware.title')),
      h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': t('firmware.source') },
        radio('catalog', t('firmware.catalog')),
        radio('custom', t('firmware.custom')),
      ),
    );
  };

  const syncHead = (): void => {
    const locked = !state.info;
    root.classList.toggle('is-locked', locked);
    if (locked) root.setAttribute('inert', '');
    else root.removeAttribute('inert');
    seg.catalog.checked = state.source === 'catalog';
    seg.custom.checked = state.source === 'custom';
    catalogPanel.hidden = state.source !== 'catalog';
    customPanel.hidden = state.source !== 'custom';
  };

  /* ------------------------------------------------------------- catalog */
  const renderCatalog = (): void => {
    const focused = catalogPanel.contains(document.activeElement) ? (document.activeElement as HTMLInputElement).value : undefined;
    clear(catalogPanel);
    catalogPanel.append(h('p', { class: 'hint' }, t('catalog.intro')));
    const chip = state.info?.chipName;
    const list = h('div', { class: 'fw-list', role: 'radiogroup', 'aria-label': t('catalog.list') });
    for (const entry of state.catalog) list.append(catalogCard(entry, chip));
    catalogPanel.append(list);
    const hasMatch = chip !== undefined && state.catalog.some((e) => e.source.chip === chip);
    if (chip && !hasMatch) {
      catalogPanel.append(h('p', { class: 'msg msg-warn' }, icon('warn'), t('catalog.no_match', { chip })));
    }
    const selectedNotBundled = state.catalog.find((e) => e.source.chip === chip && e.status !== 'ready');
    if (selectedNotBundled || (chip && !hasMatch)) {
      catalogPanel.append(h('button', { class: 'btn', type: 'button', onclick: () => setSource('custom') }, icon('upload'), t('catalog.use_custom')));
    }
    if (focused) catalogPanel.querySelector<HTMLInputElement>(`input[value="${CSS.escape(focused)}"]`)?.focus();
  };

  const catalogCard = (entry: CatalogEntry, chip: string | undefined): HTMLElement => {
    const { source } = entry;
    const wrongChip = chip !== undefined && source.chip !== chip;
    let reason: string | undefined;
    if (wrongChip) reason = t('catalog.reason.chip', { chip: source.chip });
    else if (entry.status === 'not_bundled') reason = t('catalog.reason.not_bundled');
    else if (entry.status === 'invalid') reason = t('catalog.reason.invalid');
    const disabled = reason !== undefined;
    const selected = state.catalogId === source.id && !disabled;
    const img = state.catalogImage?.entryId === source.id ? state.catalogImage : undefined;

    const input = h('input', {
      type: 'radio',
      name: 'fw-entry',
      class: 'seg-input',
      value: source.id,
      disabled,
      onchange: () => void selectCatalog(source.id),
    });
    input.checked = selected;

    const status: Node[] = [];
    if (selected && img) {
      if (img.status === 'loading') {
        const bar = h('div', { class: 'bar bar-sm', 'aria-hidden': 'true' }, h('span', { class: 'bar-fill' }));
        setVar(bar, '--p', img.total ? String(img.received / img.total) : '0');
        status.push(h('span', { class: 'pill' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('catalog.verifying')), bar);
      } else if (img.status === 'verified') {
        status.push(h('span', { class: 'pill pill-ok' }, icon('shield'), t('catalog.verified')));
      } else if (img.failure) {
        status.push(h('span', { class: 'pill pill-error' }, icon('error'), problemText(img.failure)));
      }
    }

    return h('label', { class: 'fw-card' + (disabled ? ' is-disabled' : '') + (selected ? ' is-selected' : '') },
      input,
      h('span', { class: 'fw-main' },
        h('span', { class: 'fw-name' }, `${source.label} ${source.version}`, h('span', { class: 'badge' }, source.chip)),
        h('span', { class: 'fw-meta' },
          h('code', {}, source.file),
          ` · ${t('catalog.offset')} ${formatOffset(source.offset)}`,
          entry.built ? ` · ${formatBytes(entry.built.size)}` : '',
        ),
        reason ? h('span', { class: 'fw-reason' }, icon('info'), reason) : null,
        status.length ? h('span', { class: 'fw-status' }, ...status) : null,
      ),
    );
  };

  /* -------------------------------------------------------------- custom */
  const renderCustom = (): void => {
    clear(customPanel);
    const filePicker = h('input', { type: 'file', multiple: true, class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true', onchange: () => {
      void addFiles(fromFileList(filePicker.files));
      filePicker.value = '';
    } });
    const folderPicker = h('input', { type: 'file', webkitdirectory: true, class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true', onchange: () => {
      void addFiles(fromFileList(folderPicker.files));
      folderPicker.value = '';
    } });
    const zone = h('div', { class: 'dropzone' },
      icon('upload', 'icon-lg'),
      h('p', { class: 'drop-title' }, t('custom.drop')),
      h('p', { class: 'hint' }, t('custom.drop_hint')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => filePicker.click() }, icon('file'), t('custom.choose_files')),
        h('button', { class: 'btn', type: 'button', onclick: () => folderPicker.click() }, icon('folder'), t('custom.choose_folder')),
      ),
      filePicker,
      folderPicker,
    );
    zone.addEventListener('dragenter', (e) => {
      e.preventDefault();
      zone.classList.add('is-over');
    });
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      zone.classList.add('is-over');
    });
    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget as Node | null)) zone.classList.remove('is-over');
    });
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('is-over');
      if (e.dataTransfer) void collectDropped(e.dataTransfer).then(addFiles);
    });
    customPanel.append(
      zone,
      noticesHost,
      rowsHost,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: addEmptyRow }, icon('plus'), t('custom.add_part')),
        state.rows.length ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: clearRows }, icon('trash'), t('custom.clear')) : null,
      ),
    );
    renderNotices();
    renderRows();
  };

  const renderNotices = (): void => {
    clear(noticesHost);
    for (const n of state.notices) noticesHost.append(h('p', { class: 'msg msg-info' }, icon('info'), problemText(n)));
  };

  const renderRows = (): void => {
    clear(rowsHost);
    renderNotices();
    if (state.rows.length === 0) {
      rowsHost.append(h('li', { class: 'rows-empty' }, t('custom.empty')));
      return;
    }
    const target = state.info?.target;
    for (const row of state.rows) rowsHost.append(rowItem(row, target ? suggestedOffsets(target) : []));
  };

  const rowItem = (row: CustomRow, suggestions: ReturnType<typeof suggestedOffsets>): HTMLElement => {
    const input = h('input', {
      class: 'input input-offset',
      type: 'text',
      inputmode: 'text',
      spellcheck: 'false',
      autocomplete: 'off',
      placeholder: '0x10000',
      value: row.offsetText,
      'aria-label': t('custom.offset_for', { name: row.name || t('custom.no_file') }),
      oninput: () => setRowOffset(row.id, input.value),
    });
    input.value = row.offsetText;
    const picker = (): void => {
      const f = h('input', { type: 'file', onchange: () => {
        const file = f.files?.[0];
        if (file) void setRowFile(row.id, file);
      } });
      f.click();
    };
    const roleLabel = (role: string): string => t(`custom.role.${role}`);
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('custom.suggestions') });
    for (const s of suggestions) {
      chips.append(
        h('button', { class: 'chip-btn', type: 'button', title: roleLabel(s.role), onclick: () => {
          input.value = formatOffset(s.offset);
          setRowOffset(row.id, input.value);
          input.focus();
        } }, `${formatOffset(s.offset)} · ${roleLabel(s.role)}`),
      );
    }
    return h('li', { class: 'row' },
      h('div', { class: 'row-file' },
        icon('file'),
        h('div', {},
          h('strong', { class: 'row-name' }, row.name || t('custom.no_file')),
          h('span', { class: 'hint' }, row.loading ? t('custom.reading') : row.size ? formatBytes(row.size) : ''),
          row.missingPath ? h('span', { class: 'msg msg-error inline' }, icon('error'), t('row.missing', { name: row.missingPath })) : null,
          row.problem ? h('span', { class: 'msg msg-error inline' }, icon('error'), problemText({ key: row.problem.key, params: { name: row.name, ...(row.problem.params ?? {}) } })) : null,
        ),
      ),
      h('div', { class: 'row-offset' }, h('label', { class: 'field-label' }, t('custom.offset'), input), chips),
      h('div', { class: 'row-actions' },
        h('button', { class: 'btn btn-sm', type: 'button', onclick: picker }, row.data || row.missingPath ? t('custom.replace') : t('custom.choose')),
        h('button', { class: 'btn btn-sm btn-ghost', type: 'button', 'aria-label': t('custom.remove_named', { name: row.name || t('custom.no_file') }), onclick: () => removeRow(row.id) }, icon('trash')),
      ),
    );
  };

  /* -------------------------------------------------------------- report */
  const kindBadge = (kind: PartKind): HTMLElement => h('span', { class: 'badge' }, kindText(kind));

  const renderReport = (): void => {
    clear(reportHost);
    const { plan } = state;
    if (!state.info) return;
    const report = plan.report;
    if (!report && plan.problems.length === 0) {
      if (state.source === 'custom') reportHost.append(h('p', { class: 'hint' }, t('report.empty')));
      return;
    }
    const list = h('ul', { class: 'report-list' });
    report?.parts.forEach((part, i) => {
      const hash = plan.hashes[i];
      const sorted = [...part.issues].sort((a, b) => sev(b.severity) - sev(a.severity));
      list.append(
        h('li', { class: 'report-part' + (part.ok ? '' : ' has-error') },
          h('div', { class: 'report-line' },
            h('strong', {}, part.name),
            kindBadge(part.kind),
            h('span', { class: 'hint' }, `${t('report.at')} ${formatOffset(part.offset)} · ${formatBytes(part.size)}`),
          ),
          hash ? h('p', { class: 'hash' }, h('span', {}, 'SHA-256 '), h('code', { title: hash }, hash)) : null,
          ...sorted.map((is) => h('p', { class: `msg msg-${is.severity}` }, icon(SEVERITY_ICON[is.severity]), issueText(is))),
        ),
      );
    });
    for (const p of plan.problems) list.append(h('li', { class: 'msg msg-error' }, icon('error'), problemText(p)));
    for (const is of report?.issues ?? []) list.append(h('li', { class: `msg msg-${is.severity}` }, icon(SEVERITY_ICON[is.severity]), issueText(is)));

    let verdict: HTMLElement;
    if (plan.ready) verdict = h('p', { class: 'verdict verdict-ok' }, icon('check'), t('report.ok'));
    else if (state.source === 'catalog' && state.catalogImage?.status === 'loading') verdict = h('p', { class: 'verdict' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('report.checking'));
    else verdict = h('p', { class: 'verdict verdict-error' }, icon('error'), t('report.blocked'));
    reportHost.append(h('h3', {}, t('report.title')), list, verdict);
  };

  const render = (): void => {
    buildHead();
    renderCatalog();
    renderCustom();
    renderReport();
    syncHead();
  };

  on(['board', 'lang'], render);
  on('firmware', () => {
    syncHead();
    renderCatalog();
  });
  on('rows', renderRows);
  on('plan', renderReport);
  render();
}

const sev = (s: Severity): number => (s === 'error' ? 2 : s === 'warning' ? 1 : 0);
