import './style.css';
import { getLocaleTag, initI18n, setDocumentTitle, t } from '@/i18n';
import { isolateBidi } from '@/i18n/bidi';
import { IS_FIREFOX } from '@/platform/browser-target';
import { siteFaviconUrl } from '@/platform/extension-platform';
import { findSearchMatch, normalizeForSearch } from '@/utils/search-text';
import { ThemeManager } from '@/utils/theme';
import { QUERY_LIMIT, QUICK_SEARCH_VIEW, type SearchAction, type SearchRequest, type SearchResponse, type SearchRow } from './protocol';
import { indexQuickSearch, searchQuickRows } from './search';
import { FILTERS, parseQuickQuery, type Filter } from './query';

const input = document.querySelector<HTMLInputElement>('#query')!;
const list = document.querySelector<HTMLElement>('#results')!;
const status = document.querySelector<HTMLElement>('#status')!;
const actions = document.querySelector<HTMLElement>('#actions')!;
const footer = document.querySelector<HTMLElement>('footer')!;
const popup = window.top === window;
const token = location.hash.slice(1);
if (token) connect();

function connect() {
  const port = chrome.runtime.connect({ name: QUICK_SEARCH_VIEW + token });
  const send = (request: SearchRequest) => port.postMessage(request);
  let rows: SearchRow[] = [];
  let base: ReturnType<typeof indexQuickSearch> = [];
  let dynamic: ReturnType<typeof indexQuickSearch> = [];
  let visible: { row: SearchRow; index: number; run: () => void }[] = [];
  let active = -1;
  let loaded = false;
  let localized = false;
  let choosing = false;
  let shortcut = '';
  let activation = false;
  let sourceWindowId: number | undefined;
  let filter: Filter | undefined;
  let menu: { index: number; row: SearchRow; query: string; actions: SearchAction[];
    parent?: { text: string; actions: SearchAction[] } } | undefined;
  let actionFilter = '';
  let waitingMenu: number | undefined;
  let editingName = false;
  let captureMode = false;
  let revision = 0;
  let receivedRevision = -1;
  let receivedLast: number | undefined;
  let pendingEnter = false;
  let feedback = '';
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  let paintSent = false;

  const filterChip = actionButton('', () => {
    filter = undefined;
    input.focus();
    updateQuery();
  });
  filterChip.hidden = true;
  input.before(filterChip);

  const close = () => { send({ type: 'close' }); };
  const select = (position: number, scroll = false) => {
    list.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
    active = position;
    const option = document.getElementById('option-' + active);
    if (!option) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  };

  function requestChoice(index: number, action?: string, value?: string) {
    if (choosing || !document.hasFocus()) return;
    choosing = true;
    feedback = '';
    status.textContent = t('quickSearch.opening');
    send({ type: 'choose', index, action, value });
  }

  function formatNumber(value: string) {
    return new Intl.NumberFormat(getLocaleTag(), { useGrouping: false, maximumSignificantDigits: 14 }).format(Number(value));
  }

  function translated(row: SearchRow): SearchRow {
    if (row.kind === 'calculator') return { ...row, title: formatNumber(row.title) };
    if (!row.label) return row;
    const title = t('quickSearch.' + row.label, { text: row.title });
    return {
      ...row,
      title,
      extra: row.kind === 'command' ? t('quickSearch.keywords.' + row.label.split('.')[1]) : row.extra,
    };
  }

  function rebuildBase() {
    base = indexQuickSearch(rows.map(translated));
  }

  function updateQuery() {
    pendingEnter = false;
    feedback = '';
    if (!menu && !editingName) {
      dynamic = [];
      receivedLast = undefined;
      const text = captureMode ? '+' + input.value : input.value;
      send({ type: 'query', text, filter, revision: ++revision });
    }
    render(true);
  }

  function actionTitle(action: SearchAction) {
    return action.title ?? (action.label ? t('quickSearch.' + action.label) : t('quickSearch.action.' + action.id));
  }

  function runMenuAction(action: SearchAction) {
    if (!menu) return;
    if (action.id === 'setShortName') {
      editingName = true;
      actionFilter = input.value;
      input.value = menu.row.shortName ?? '';
      input.select();
      render(true);
      return;
    }
    requestChoice(menu.index, action.id);
  }

  function back() {
    if (editingName) {
      editingName = false;
      input.value = actionFilter;
      render(true);
      return true;
    }
    if (menu?.parent) {
      input.value = menu.parent.text;
      menu = { ...menu, actions: menu.parent.actions, parent: undefined };
      render(true);
      return true;
    }
    if (menu) {
      const { query } = menu;
      menu = undefined;
      waitingMenu = undefined;
      input.value = query;
      updateQuery();
      return true;
    }
    if (captureMode) {
      captureMode = false;
      input.value = '';
      updateQuery();
      return true;
    }
    if (filter) {
      filter = undefined;
      updateQuery();
      return true;
    }
    return false;
  }

  function render(reset = false) {
    const previous = reset ? undefined : visible[active]?.index;
    const parsed = parseQuickQuery(captureMode ? '+' + input.value : input.value, filter);
    const empty = !input.value.trim() && !filter && parsed.mode === 'search' && !menu;
    const showingFilters = !menu && parsed.mode === 'filters';
    let sections: { title: string; items: typeof visible }[];
    filterChip.hidden = !filter || !!menu || captureMode;
    if (filter) {
      filterChip.textContent = t('quickSearch.filter.' + filter);
      filterChip.setAttribute('aria-label', t('quickSearch.removeFilter', { name: filterChip.textContent }));
    }
    input.maxLength = editingName ? 40 : QUERY_LIMIT;
    input.placeholder = t(editingName ? 'quickSearch.shortNameInput' : menu ? 'quickSearch.filterActions'
      : captureMode ? 'quickSearch.noteInput' : 'quickSearch.placeholder');
    input.setAttribute('aria-label', t(editingName ? 'quickSearch.shortNameInput' : menu ? 'quickSearch.filterActions'
      : captureMode ? 'quickSearch.noteInput' : 'quickSearch.title'));
    if (editingName && menu) {
      sections = [{ title: t('quickSearch.shortNameInput'), items: [{
        row: { kind: 'command', title: t('quickSearch.action.setShortName'), recent: 0, detail: input.value },
        index: -1, run: () => { if (menu) requestChoice(menu.index, 'setShortName', input.value); },
      }] }];
    } else if (menu) {
      const words = normalizeForSearch(input.value).split(' ').filter(Boolean);
      sections = [{ title: t('quickSearch.actionMenu'), items: menu.actions.flatMap((action, position) => {
        const title = actionTitle(action);
        if (!words.every(word => normalizeForSearch(title + ' ' + (action.shortcut ?? '')).includes(word))) return [];
        return [{
          row: { kind: 'command', title, recent: 0, detail: action.shortcut ?? '' },
          index: position, run: () => runMenuAction(action),
        }];
      }) }];
    } else if (showingFilters) {
      sections = [{ title: t('quickSearch.filters'), items: (Object.keys(FILTERS) as Filter[]).flatMap((kind, position) => {
        const title = t('quickSearch.filter.' + kind);
        if (!normalizeForSearch(title + ' ' + kind).includes(parsed.text)) return [];
        return [{
          row: { kind: 'command', title, recent: 0, detail: '' }, index: position, run: () => {
            filter = kind;
            input.value = '';
            updateQuery();
          },
        }];
      }) }];
    } else {
      const matches = parsed.mode === 'note'
        ? dynamic.filter(entry => entry.row.kind === 'capture')
        : searchQuickRows(dynamic.length ? [...base, ...dynamic] : base, parsed.text, filter, receivedLast);
      const items = matches.map(entry => ({ ...entry, run: () => requestChoice(entry.index) }));
      sections = empty ? [
        { title: t('quickSearch.favorites'), items: items.filter(item => item.row.favorite) },
        { title: t('quickSearch.recentTabs'), items: items.filter(item => !item.row.favorite && item.row.kind === 'open') },
        { title: t('quickSearch.recentGroups'), items: items.filter(item => !item.row.favorite && item.row.kind === 'group') },
      ] : [{ title: t('quickSearch.results'), items }];
    }
    visible = sections.flatMap(section => section.items);
    let position = 0;
    list.replaceChildren(...sections.flatMap(({ title, items }) => {
      if (!items.length) return [];
      const section = document.createElement('div');
      const heading = document.createElement('div');
      heading.id = 'section-' + position;
      heading.className = 'section-label';
      heading.textContent = title;
      section.setAttribute('role', 'group');
      section.setAttribute('aria-labelledby', heading.id);
      section.append(heading);
      for (const item of items) {
        const slot = position++;
        const option = renderRow(item.row, slot, menu ? input.value : parsed.text, !!menu || showingFilters);
        option.addEventListener('pointerdown', event => event.preventDefault());
        option.addEventListener('click', event => {
          if (!event.isTrusted) return;
          select(slot);
          item.run();
        });
        section.append(option);
      }
      return [section];
    }));
    list.hidden = !visible.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    status.textContent = feedback || (loaded
      ? visible.length ? '' : t(empty ? 'quickSearch.empty' : 'quickSearch.noResults')
      : t('quickSearch.loading'));
    if (reset) list.scrollTop = 0;
    const selected = previous === undefined ? -1 : visible.findIndex(item => item.index === previous);
    select(selected >= 0 ? selected : visible.length ? 0 : -1);
    if (loaded && localized && !paintSent) {
      paintSent = true;
      requestAnimationFrame(() => setTimeout(() => {
        if (activation) send({ type: 'painted' });
      }, 0));
    }
  }

  function displayFeedback(label: string) {
    feedback = t(label === 'focusAccess' ? 'settings.focus.siteAccessRequired' : 'quickSearch.' + label);
    status.textContent = feedback;
  }

  function showUndo(until: number) {
    clearTimeout(undoTimer);
    const button = actionButton(t('quickSearch.action.undo'), () => {
      button.remove();
      actions.hidden = true;
      input.focus();
      send({ type: 'undo' });
    });
    actions.replaceChildren(button);
    actions.hidden = false;
    undoTimer = setTimeout(() => {
      if (actions.contains(button)) {
        if (document.activeElement === button) input.focus();
        actions.hidden = true;
      }
    }, Math.max(0, until - Date.now()));
  }

  port.onMessage.addListener((message: SearchResponse) => {
    switch (message.type) {
      case 'ready':
        sourceWindowId = message.sourceWindowId;
        document.body.classList.toggle('popup', popup);
        document.body.hidden = false;
        activation = true;
        input.focus();
        void ThemeManager.initializeTheme();
        void initI18n().then(() => {
          localized = true;
          setDocumentTitle('quickSearch.title');
          list.setAttribute('aria-label', t('quickSearch.results'));
          footer.textContent = t('quickSearch.keys');
          rebuildBase();
          render();
        });
        break;
      case 'rows':
        rows = message.replace ? message.rows : [...rows, ...message.rows];
        if (message.shortcut !== undefined) shortcut = message.shortcut;
        loaded = true;
        if (localized) {
          if (message.replace) rebuildBase();
          else base.push(...indexQuickSearch(message.rows.map(translated)));
          if (!choosing) render();
        }
        break;
      case 'queryRows': {
        if (message.revision !== revision) break;
        const firstResponse = receivedRevision !== message.revision;
        receivedRevision = message.revision;
        receivedLast = message.lastIndex;
        dynamic = indexQuickSearch(message.rows.map(translated));
        if (localized && !choosing && !menu) {
          render(firstResponse);
          if (pendingEnter && visible.length) {
            pendingEnter = false;
            visible[active]?.run();
          }
        }
        break;
      }
      case 'actions': {
        if (waitingMenu !== message.index && menu?.index !== message.index) break;
        const item = menu?.row ?? visible.find(row => row.index === message.index)?.row;
        waitingMenu = undefined;
        choosing = false;
        if (!item) break;
        const parent = menu && message.level === 'groups' ? { text: input.value, actions: menu.actions } : undefined;
        menu = { index: message.index, row: item, query: menu?.query ?? input.value, actions: message.actions, parent };
        input.value = '';
        feedback = '';
        render(true);
        break;
      }
      case 'compose':
        menu = undefined;
        choosing = false;
        filter = undefined;
        captureMode = true;
        input.value = '';
        updateQuery();
        break;
      case 'clipboard':
        choosing = false;
        void copyText(message.number ? formatNumber(message.text) : message.text)
          .then(() => displayFeedback('copied')).catch(() => displayFeedback('copyFailed'));
        break;
      case 'done':
        choosing = false;
        if (menu) input.value = menu.query;
        if (message.label === 'noteSaved') { input.value = ''; captureMode = false; }
        menu = undefined;
        editingName = false;
        updateQuery();
        displayFeedback(message.label);
        if (message.undoUntil) showUndo(message.undoUntil);
        break;
      default:
        choosing = false;
        waitingMenu = undefined;
        status.textContent = feedback = message.type === 'addresses'
          ? [
            ...new Set(message.failures.map(failure => t('feedback.savedAddress.' + failure.reason))),
            ...(message.groupingFailed ? [t('quickSearch.groupingFailed')] : []),
          ].join(' ')
          : t(message.type === 'groupingFailed' ? 'quickSearch.groupingFailed' : 'quickSearch.failed');
        if (message.type === 'addresses') {
          const copy = actionButton(t('feedback.savedAddress.copy'), () => {
            const urls = [...new Set(message.failures.map(failure => failure.url))].join('\n');
            void copyText(urls).catch(() => { status.textContent = t('feedback.savedAddress.copyFailed'); });
          });
          const buttons = [copy];
          if (message.failures.some(failure => failure.reason === 'fileAccess')) {
            buttons.push(actionButton(t('feedback.savedAddress.extensionSettings'), () => {
              void chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}`, windowId: sourceWindowId })
                .then(tab => chrome.windows.update(tab.windowId, { focused: true }))
                .then(close)
                .catch(() => { status.textContent = t('feedback.savedAddress.settingsFailed'); });
            }));
          }
          actions.replaceChildren(...buttons);
          actions.hidden = false;
        }
    }
  });

  port.onDisconnect.addListener(() => { activation = false; clearTimeout(undoTimer); document.body.hidden = true; });
  input.addEventListener('input', event => {
    if (event.isTrusted && localized && !choosing) {
      waitingMenu = undefined;
      updateQuery();
    }
  });
  document.addEventListener('keydown', event => {
    if (!activation || !localized || !event.isTrusted) return;
    event.stopPropagation();
    const key = event.key;
    if (event.isComposing) return;
    const chord = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Command', key.toUpperCase()]
      .filter(Boolean).join('+');
    if (key === 'Escape' || chord === shortcut) {
      event.preventDefault();
      if (waitingMenu !== undefined) { waitingMenu = undefined; return; }
      if (chord === shortcut || !back()) close();
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && key.toLowerCase() === 'k') {
      event.preventDefault();
      if (menu || editingName || choosing) return;
      const item = visible[active];
      if (item && item.row.index !== undefined) {
        waitingMenu = item.index;
        send({ type: 'actions', index: item.index });
      }
    } else if (event.target === input && key === 'Backspace' && !input.value && filter && !menu) {
      event.preventDefault();
      back();
    } else if (key === 'Tab') {
      event.preventDefault();
      const targets = [input, ...(!filterChip.hidden ? [filterChip] : []),
        ...(!actions.hidden ? Array.from(actions.querySelectorAll('button')) : [])];
      const current = targets.findIndex(target => target === document.activeElement);
      targets[(current + (event.shiftKey ? -1 : 1) + targets.length) % targets.length].focus();
    } else if (event.target === input && ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter'].includes(key)) {
      if ((key === 'Home' || key === 'End') && (editingName || event.shiftKey || event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (choosing) return;
      if (key === 'Enter') {
        if (!menu && receivedRevision !== revision && parseQuickQuery(input.value, filter).mode !== 'filters') {
          pendingEnter = true;
          return;
        }
        const item = visible[active];
        if (item && !menu && (event.ctrlKey || event.metaKey) && item.row.kind === 'group') requestChoice(item.index, 'restoreGroup');
        else item?.run();
      } else if (visible.length) select(key === 'Home' ? 0 : key === 'End' ? visible.length - 1
        : Math.max(0, Math.min(visible.length - 1, active + (key === 'ArrowDown' ? 1 : -1))), true);
    }
  });
  document.body.addEventListener('click', event => {
    if (event.isTrusted && event.target === document.body) close();
  });
  window.addEventListener('blur', () => {
    if (activation && !choosing) close();
  });
}

async function copyText(text: string) {
  // The host can disable Async Clipboard in an iframe. The extension already
  // has clipboardWrite, which also allows its focused document to issue Copy.
  if (!popup) {
    let written = false;
    const onCopy = (event: ClipboardEvent) => {
      if (!event.isTrusted || !event.clipboardData) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', text);
      written = true;
    };
    document.addEventListener('copy', onCopy);
    try { document.execCommand('copy'); } finally { document.removeEventListener('copy', onCopy); }
    if (written) return;
  }
  await navigator.clipboard.writeText(text);
}

function actionButton(label: string, run: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', event => { if (event.isTrusted) run(); });
  return button;
}

function renderRow(row: SearchRow, position: number, query: string, menu = false) {
  const option = document.createElement('div');
  option.id = 'option-' + position;
  option.setAttribute('role', 'option');
  option.setAttribute('aria-selected', 'false');

  const icon = document.createElement('span');
  icon.className = row.kind === 'group' || row.kind === 'project' ? 'row-icon folder' : 'row-icon';
  icon.setAttribute('aria-hidden', 'true');
  const dataIcon = row.favicon && /^data:image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(row.favicon);
  const favicon = dataIcon ? row.favicon : !IS_FIREFOX && /^https?:/i.test(row.url ?? '')
    ? siteFaviconUrl(row.url!, 16) : undefined;
  if (favicon) {
    const image = document.createElement('img');
    image.alt = '';
    image.addEventListener('error', () => image.remove(), { once: true });
    image.src = favicon;
    icon.append(image);
  }

  const label = document.createElement('span');
  label.className = 'row-text';
  const title = document.createElement('bdi');
  title.dir = 'auto';
  markTitle(title, row.title, query);
  label.append(title);
  if (row.detail) {
    const detail = document.createElement('bdi');
    detail.className = 'detail';
    detail.dir = row.kind === 'open' ? 'ltr' : 'auto';
    detail.textContent = row.kind === 'open' ? row.detail.replace(/^[\w+.-]+:\/\//, '') : row.detail;
    label.append(detail);
  }
  const source = document.createElement('span');
  source.className = 'source';
  source.textContent = isolateBidi(t('quickSearch.source.' + row.kind));
  if (menu) {
    option.classList.add('plain-option');
    option.append(label);
  }
  else option.append(icon, label, source);
  return option;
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
