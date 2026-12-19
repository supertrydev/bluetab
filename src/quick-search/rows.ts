import { getLocaleTag, t } from '@/i18n';
import { IS_FIREFOX } from '@/platform/browser-target';
import { siteFaviconUrl } from '@/platform/extension-platform';
import { findSearchMatch, normalizeForSearch } from '@/utils/search-text';
import { icon, type Icon } from './icons';
import type { SearchAction, SearchKind, SearchRow } from './protocol';
import { isFallback } from './search';
import { FILTERS, type Filter } from './query';
import { actionShortcuts, keyCaps } from './shortcuts';

const kinds: Record<SearchKind, Icon> = {
  open: 'PanelTop', saved: 'Save', group: 'Folder', project: 'Layers', note: 'StickyNote', archive: 'Archive',
  archivedTab: 'Archive', command: 'SquareTerminal', bookmark: 'Bookmark', history: 'History', link: 'Link2',
  calculator: 'Calculator', web: 'Globe', capture: 'SquarePen', address: 'ArrowUpRight',
};
const symbols: Record<string, Icon> = {
  switchTab: 'PanelTop', copyAddress: 'Link2', copyMarkdown: 'Copy', save: 'Save', saveGroup: 'FolderPlus',
  pin: 'Pin', unpin: 'PinOff', mute: 'VolumeX', unmute: 'Volume2', suspend: 'Moon', moveWindow: 'ArrowUpRight',
  closeTab: 'X', open: 'ArrowUpRight', openBackground: 'PanelTop', showGroup: 'Folder', restoreGroup: 'RotateCcw',
  copyGroup: 'Copy', showNote: 'StickyNote', copyNote: 'Copy', openNotePage: 'Link2', showArchive: 'Archive',
  restoreArchive: 'RotateCcw', copyResult: 'Copy', saveNote: 'SquarePen', searchWeb: 'Globe', addFavorite: 'Star',
  removeFavorite: 'Star', setShortName: 'SquarePen', closeDuplicates: 'Copy', suspendOthers: 'Moon', pinTab: 'Pin',
  unpinTab: 'PinOff', muteTab: 'VolumeX', unmuteTab: 'Volume2', copyTabAddress: 'Link2', copyTabMarkdown: 'Copy',
  startFocus: 'Shield', stopFocus: 'Shield', startPomodoro: 'Timer', stopPomodoro: 'Timer', resumePomodoro: 'Timer',
  pausePomodoro: 'Timer', lightTheme: 'Sun', darkTheme: 'Moon', systemTheme: 'Monitor', manager: 'Layers',
  brainDump: 'StickyNote', flow: 'Route', archive: 'Archive', statistics: 'BarChart2', feeds: 'Rss', settings: 'Settings2', searchSettings: 'Settings2',
  newNote: 'SquarePen', restoreLast: 'RotateCcw',
};

export const label = (key: string) => t('quickSearch.' + key);
export const filterIcon = (kind: Filter) => kinds[FILTERS[kind][0]];
export const filterTitle = (kind: Filter) => label('filter.' + kind);
export const actionTitle = (action: SearchAction) => action.title ?? label(action.label ?? 'action.' + action.id);

export function formatNumber(value: string) {
  return new Intl.NumberFormat(getLocaleTag(), { useGrouping: false, maximumSignificantDigits: 14 }).format(Number(value));
}

export function translated(row: SearchRow): SearchRow {
  if (row.kind === 'calculator') return { ...row, title: formatNumber(row.title) };
  if (!row.label) return row;
  return {
    ...row,
    title: t('quickSearch.' + row.label, { text: row.title }),
    extra: row.kind === 'command' ? label('keywords.' + row.label.split('.')[1]) : row.extra,
  };
}

export function primary(row: SearchRow) {
  const actions: Partial<Record<SearchKind, string>> = {
    open: 'switchTab', group: 'showGroup', archive: 'showArchive', note: 'showNote', calculator: 'copyResult',
    web: 'searchWeb', capture: 'saveNote',
  };
  if (row.kind === 'command') return row.title;
  if (row.kind === 'link' && row.extra?.includes(' ')) return label('searchSite');
  return label('action.' + (actions[row.kind] ?? 'open'));
}

export function element(className: string, text = '', tag = 'div') {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function keys(shortcut: string) {
  const group = element('keys');
  group.dir = 'ltr';
  for (const cap of keyCaps(shortcut)) group.append(element('', cap, 'kbd'));
  return group;
}

export function button(title: string, run: () => void, ...content: (Node | string)[]) {
  const node = document.createElement('button');
  node.type = 'button';
  node.title = title;
  node.setAttribute('aria-label', title);
  node.append(...(content.length ? content : [title]));
  node.addEventListener('click', event => {
    if (event.isTrusted && document.hasFocus()) run();
  });
  return node;
}

function glyph(row: SearchRow, size = 18) {
  const command = row.label?.split('.')[1];
  const fallback = icon(command ? symbols[command] ?? 'Save' : kinds[row.kind], size);
  if (!['open', 'saved', 'archivedTab', 'bookmark', 'history', 'link', 'address'].includes(row.kind)) return fallback;
  const dataIcon = row.favicon && /^data:image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(row.favicon);
  const favicon = dataIcon ? row.favicon : !IS_FIREFOX && /^https?:/i.test(row.url ?? '')
    ? siteFaviconUrl(row.url!, 16) : undefined;
  if (favicon) {
    const image = document.createElement('img');
    image.alt = '';
    image.width = image.height = size;
    image.addEventListener('error', () => image.replaceWith(fallback), { once: true });
    image.src = favicon;
    return image;
  }
  return fallback;
}

function host(row: SearchRow) {
  if (!row.url) return row.detail;
  if (/^(chrome|moz)-extension:/.test(row.url)) return '';
  try { return new URL(row.url).hostname.replace(/^www\./, ''); } catch { return row.detail; }
}

export function targetCard(row: SearchRow) {
  const card = element('target');
  card.append(glyph(row, 32), element('', row.title, 'bdi'), element('detail', host(row) || label('source.' + row.kind), 'bdi'));
  return card;
}

function rowNode(title: string, symbol: Node, query: string, detail = '') {
  const option = element('row');
  const name = element('name', '', 'bdi');
  markTitle(name, title, query);
  option.append(symbol, name);
  if (detail) {
    const meta = element('detail', '', 'bdi');
    markTitle(meta, detail, query);
    option.append(meta);
  }
  // A tooltip only where text is cut off; otherwise it repeats the row and covers the footer.
  option.addEventListener('pointerenter', () => {
    const cut = [...option.children].some(child => child.scrollWidth > child.clientWidth);
    option.title = cut ? [title, detail].filter(Boolean).join(' · ') : '';
  });
  return option;
}

export function filterRow(kind: Filter, query: string, count?: number) {
  return rowNode(filterTitle(kind), icon(filterIcon(kind)), query, count?.toLocaleString(getLocaleTag()));
}

export function actionRow(action: SearchAction, query: string) {
  const id = action.label?.split('.')[1] ?? action.id;
  const row = rowNode(actionTitle(action), icon(symbols[id] ?? (action.title ? 'Folder' : 'Save')), query);
  const shortcut = action.shortcut || actionShortcuts[id];
  if (shortcut) row.append(keys(shortcut));
  row.append(element('enter', 'Enter', 'kbd'));
  if (['save', 'addFavorite', 'removeFavorite'].includes(action.id)) row.classList.add('divider');
  if (action.id === 'closeTab') row.classList.add('danger');
  return row;
}

export function resultRow(row: SearchRow, query: string) {
  const kind = row.kind;
  const source = label('source.' + kind);
  if (isFallback(row)) {
    const title = kind === 'capture' ? label('action.saveNote') : kind === 'web' ? label('action.searchWeb') : label('openAddress');
    const fallback = rowNode(title, glyph(row), '', '“' + query.trim() + '”');
    fallback.setAttribute('aria-label', row.title);
    return fallback;
  }
  const linkQuery = kind === 'link' && row.extra?.includes(' ') ? row.extra.slice(row.extra.indexOf(' ') + 1).trim() : '';
  const detail = !query && row.tabCount !== undefined ? t('common.tabsCount', { count: row.tabCount })
    : kind === 'open' ? host(row) : kind === 'saved' ? row.detail
    : kind === 'link' ? linkQuery ? '' : host(row)
    : ['project', 'group', 'note', 'archive', 'archivedTab', 'bookmark', 'history'].includes(kind) ? source : '';
  const title = linkQuery ? row.title + ' · ' + linkQuery : row.title;
  const node = rowNode(title, glyph(row, kind === 'calculator' ? 24 : 18), linkQuery ? '' : query, detail);
  node.setAttribute('aria-label', [source, title, detail !== source && detail, row.locked && label('locked'), row.shortName]
    .filter(Boolean).join(', '));
  if (row.locked) node.append(icon('Lock', 14));
  if (row.pinned || row.muted) node.append(icon(row.pinned ? 'Pin' : 'VolumeX', 14));
  if (row.shortName) node.append(element('alias', row.shortName, 'bdi'));
  if (kind === 'calculator') {
    node.classList.add('calc');
    node.append(icon('Copy', 20));
  }
  if (kind === 'link') node.append(icon('ArrowUpRight', 16));
  return node;
}

function markTitle(element: HTMLElement, original: string, query: string) {
  // Bound work on very long page titles and share the app's original-text offsets.
  const title = original.length > 300 ? original.slice(0, 300) + '…' : original;
  const matches = [...new Set(normalizeForSearch(query).split(' ').filter(Boolean))]
    .map(word => findSearchMatch(title, word))
    .filter(hit => hit !== null)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let offset = 0;
  for (const match of matches) {
    if (match.end <= offset) continue;
    element.append(title.slice(offset, Math.max(offset, match.start)));
    const mark = document.createElement('mark');
    mark.textContent = title.slice(Math.max(offset, match.start), match.end);
    element.append(mark);
    offset = match.end;
  }
  element.append(title.slice(offset));
}
