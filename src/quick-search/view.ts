import { t } from '@/i18n';
import { normalizeForSearch } from '@/utils/search-text';
import { QUERY_LIMIT, type SearchAction, type SearchResponse, type SearchRow } from './protocol';
import { inlineSearchRows, isFallback, searchQuickRows, type indexQuickSearch } from './search';
import { FILTERS, type Filter } from './query';
import { actionShortcuts } from './shortcuts';
import type { createList, Option } from './list';
import { icon } from './icons';
import {
  actionRow, actionTitle, button, element, filterIcon, filterRow, filterTitle, keys, label, primary, resultRow, targetCard,
} from './rows';

export const input = document.querySelector<HTMLInputElement>('#query')!;
export const note = document.querySelector<HTMLTextAreaElement>('#note')!;
export const box = document.querySelector('main')!;
const lead = document.querySelector<HTMLElement>('#lead')!;
const mark = lead.querySelector('img') ?? new Image(23, 23);
const tools = document.querySelector<HTMLElement>('#tools')!;
const context = document.querySelector<HTMLElement>('#context')!;
export const status = document.querySelector<HTMLElement>('#status')!;
export const actions = document.querySelector<HTMLElement>('#actions')!;
const footer = document.querySelector<HTMLElement>('footer')!;

export interface Menu {
  row: SearchRow;
  query: string;
  actions: SearchAction[];
  parent?: { text: string; actions: SearchAction[] };
}

interface View {
  inline?: boolean;
  home?: boolean;
  paused?: boolean;
  movedSelection?: boolean;
  list: ReturnType<typeof createList>;
  base: ReturnType<typeof indexQuickSearch>;
  dynamic: ReturnType<typeof indexQuickSearch>;
  receivedLast?: number;
  menu?: Menu;
  filter?: Filter;
  sources?: Extract<SearchResponse, { type: 'sources' }>;
  settings?: SearchRow;
  privateWindow: boolean;
  notesEnabled: boolean;
  loaded: boolean;
  writing: boolean;
  picking: boolean;
  editingName: boolean;
  detached: boolean;
  undo: boolean;
  feedback: string;
  setFilter: (kind?: Filter, retain?: boolean) => void;
  pick: () => void;
  write: () => void;
  toggleAttachment: () => void;
  enter: (chord: string) => void;
  openMenu: () => void;
  back: () => void;
  runMenuAction: (action: SearchAction) => void;
  requestChoice: (row: SearchRow) => void;
}

export function renderView({
  inline, home, paused, movedSelection, list, base, dynamic, receivedLast, menu, filter, sources, settings, privateWindow, notesEnabled, loaded,
  writing, picking, editingName, detached, undo, feedback, setFilter, pick, write, toggleAttachment, enter,
  openMenu, back, runMenuAction, requestChoice,
}: View, reset: boolean) {
  function renderHeader() {
    lead.replaceChildren();
    tools.replaceChildren();
    const nested = menu || writing || picking;
    const prompt = inline && !nested ? t('newTab.searchPlaceholder') : label(writing ? 'noteInput' : editingName ? 'shortNameInput' : menu?.parent ? 'chooseGroup'
      : menu ? 'filterActions' : picking ? 'findFilter' : 'placeholder');
    input.hidden = writing;
    note.hidden = !writing;
    input.maxLength = editingName ? 40 : QUERY_LIMIT;
    const field = writing ? note : input;
    field.placeholder = prompt;
    field.setAttribute('aria-label', filter && !nested ? filterTitle(filter) : prompt);
    if (nested) {
      lead.append(button(label('back'), back, icon('ArrowLeft')));
      if (picking) lead.append(icon('ListFilter'), label('filters'));
      return;
    }
    if (filter) {
      const chip = button(t('quickSearch.removeFilter', { name: filterTitle(filter) }), () => setFilter(undefined, true),
        icon(filterIcon(filter), 15), element('name', filterTitle(filter)), icon('X', 14));
      chip.className = 'chip';
      lead.append(chip);
    } else {
      mark.alt = '';
      if (!mark.src) mark.src = chrome.runtime.getURL('src/assets/icon48.png');
      lead.append(mark);
    }
    if (input.value) tools.append(button(label('clear'), () => setFilter(filter), icon('X', 17)));
    else if (!filter) tools.append(button(label('filters'), pick, icon('ListFilter', 16), label('all'), keys('/')));
    if (settings && !home) tools.append(button(label('preferences.title'), () => requestChoice(settings), icon('Settings2', 17)));
  }

  function renderFooter(option?: Option) {
    footer.replaceChildren();
    if (undo) return;
    if (menu || picking || writing) footer.append(button(label('back'), back, keys('Esc'), label('back')));
    else if (notesEnabled) {
      const title = label('command.newNote');
      const add = button(title, () => write(), icon('SquarePen', 16), element('name', title), keys('+'));
      add.className = 'add';
      footer.append(add);
    }
    footer.append(element('push'));
    const row = option?.row;
    if (row && !(row.transient && ['calculator', 'web', 'capture', 'command'].includes(row.kind))) {
      const title = label('actionMenu');
      const more = button(title, openMenu, title, keys('Ctrl+K'));
      more.className = 'more';
      footer.append(more);
    }
    const title = writing || editingName ? t('common.save') : option?.primary;
    if (title) {
      const go = button(title, () => enter('Enter'), element('name', title), keys('↵'));
      go.className = 'go';
      go.disabled = writing && !note.value.trim();
      footer.append(go);
    }
  }

  function result(entry: typeof base[number]): Option {
    const row = entry.row;
    return { row, node: resultRow(row, input.value), primary: primary(row), run: () => requestChoice(row) };
  }

  function scope(kind: Filter, count?: number): Option {
    return { node: filterRow(kind, picking ? input.value : '', count), primary: label('applyFilter'),
      run: () => setFilter(kind, !picking) };
  }

  function renderFilters() {
    const kinds = (Object.keys(FILTERS) as Filter[]).filter(kind => {
      if (privateWindow) return kind === 'tabs' || kind === 'commands';
      if (kind === 'notes') return notesEnabled;
      if (kind === 'bookmarks' || kind === 'history') return sources?.[kind];
      return true;
    });
    const query = normalizeForSearch(input.value);
    list.group(list.side, kinds.filter(kind => normalizeForSearch(filterTitle(kind) + ' ' + kind).includes(query))
      .map(kind => ({ ...scope(kind), preview: () => {
        const items = searchQuickRows(base, '', kind).slice(0, 7);
        list.results.replaceChildren(element('head', filterTitle(kind)), ...items.map(entry => resultRow(entry.row, '')));
        if (!items.length) list.results.append(element('empty', label('noResults')));
      } })));
  }

  function renderSearch() {
    const query = input.value.trim();
    if (inline) {
      list.group(list.results, inlineSearchRows(base, dynamic, query, filter, receivedLast).map(result));
      return true;
    }
    const counts = new Map<SearchRow['kind'], number>();
    const matches = searchQuickRows(dynamic.length ? [...base, ...dynamic] : base, query, filter, receivedLast, Date.now(), counts);
    if (!query && !filter) {
      const favorites = matches.filter(entry => entry.row.favorite);
      if (favorites.length) {
        list.group(list.side, favorites.map(result), label('favorites'));
        list.side.querySelector('.head')!.prepend(icon('Star', 14));
      } else {
        const kinds: Filter[] = privateWindow ? ['tabs', 'commands'] : ['tabs', 'commands', 'groups'];
        list.group(list.side, kinds.map(kind => scope(kind)), label('filters'));
      }
      for (const kind of ['open', 'group']) {
        list.group(list.results, matches.filter(entry => !entry.row.favorite && entry.row.kind === kind).map(result),
          label(kind === 'open' ? 'recentTabs' : 'recentGroups'));
      }
      if (!matches.length) list.group(list.results, base.filter(item => ['command.copyTabAddress', 'command.newNote',
        'command.copyTabMarkdown', 'command.manager'].includes(item.row.label ?? '')).map(result), filterTitle('commands'));
      return !favorites.length;
    }
    // A calculation or an explicit site query has its own compact result.
    const first = matches[0]?.row;
    if (first?.kind === 'calculator' || first?.kind === 'link' && first.extra?.includes(' ')) {
      list.group(list.results, [result(matches[0])]);
      return true;
    }
    if (!filter && !window.matchMedia('(max-width:520px)').matches) {
      const scopes = (Object.keys(FILTERS) as Filter[]).flatMap(kind => {
        const count = FILTERS[kind].reduce((sum, source) => sum + (counts.get(source) ?? 0), 0);
        return count ? [scope(kind, count)] : [];
      });
      list.group(list.side, scopes, label('sources'));
    }
    const hits = matches.filter(entry => !isFallback(entry.row));
    list.group(list.results, hits.map(result));
    list.group(list.results, matches.filter(entry => isFallback(entry.row)).map(result), label(hits.length ? 'other' : 'noResults'));
    return true;
  }

  const selected = list.current?.row;
  const previous = reset || !selected || (inline ? !movedSelection : isFallback(selected)) ? undefined : selected.index;
  const hadFocus = box.contains(document.activeElement);
  box.className = undo ? 'done' : writing ? 'note' : menu ? 'menu' : picking ? 'filter' : !home && (filter || input.value) ? 'search' : 'home';
  context.replaceChildren();
  list.clear(reset);
  renderHeader();
  if (home || paused) {
    list.finish(true, () => footer.replaceChildren());
    status.textContent = feedback;
    return;
  }
  let startOnResults = false;
  if (undo) {
    context.append(icon('CircleCheck', 25), element('', feedback, 'strong'));
  } else if (writing) {
    context.append(icon('StickyNote'), t('settingsTabs.brainDump'));
    const recent = base.filter(entry => entry.row.kind === 'note').sort((a, b) => b.row.recent - a.row.recent).slice(0, 3);
    const heading = element('head', t('settingsTabs.brainDump'));
    heading.prepend(icon('StickyNote'));
    list.side.append(heading, ...recent.map(({ row }) => element('excerpt', row.title, 'bdi')));
    if (!recent.length) list.side.append(element('excerpt', label('noteHint')));
    if (sources?.attachment) {
      const title = t(detached ? 'brainDumpModal.attachActiveTab' : 'brainDumpModal.detachActiveTab');
      const page = sources.attachment.replace(/^https?:\/\//, '');
      const toggle = button(title, () => {
        toggleAttachment();
        note.focus();
      }, icon(detached ? 'PanelTop' : 'Link2', 15), element('name', detached ? title : page, 'bdi'));
      if (!detached) toggle.append(icon('X', 14));
      toggle.className = 'attachment';
      list.results.append(toggle);
    }
  } else if (menu) {
    list.side.append(targetCard(menu.row));
    const words = normalizeForSearch(input.value).split(' ').filter(Boolean);
    if (!editingName) list.group(list.results, menu.actions.flatMap(action => {
      const title = actionTitle(action);
      const text = normalizeForSearch(title + ' ' + (action.shortcut || actionShortcuts[action.id] || ''));
      if (!words.every(word => text.includes(word))) return [];
      return [{ node: actionRow(action, input.value), primary: menu?.parent ? label('action.saveGroup') : title,
        run: () => runMenuAction(action) }];
    }));
    else list.results.append(element('head', label('shortNameInput')));
  } else if (picking) renderFilters();
  else startOnResults = renderSearch();
  list.finish(startOnResults, renderFooter, previous);
  status.textContent = feedback || (!loaded ? label('loading') : list.length || writing || editingName ? '' : label('noResults'));
  if (hadFocus && !box.contains(document.activeElement)) (writing ? note : input).focus();
}
