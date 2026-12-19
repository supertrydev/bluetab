import './style.css';
import { initI18n, setDocumentTitle, t } from '@/i18n';
import { isolateBidi } from '@/i18n/bidi';
import { IS_FIREFOX } from '@/platform/browser-target';
import { siteFaviconUrl } from '@/platform/extension-platform';
import { findSearchMatch, normalizeForSearch } from '@/utils/search-text';
import { ThemeManager } from '@/utils/theme';
import { QUICK_SEARCH_VIEW, type SearchResponse, type SearchRow } from './protocol';
import { indexQuickSearch, searchQuickRows } from './search';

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
  let index: ReturnType<typeof indexQuickSearch> = [];
  let visible: ReturnType<typeof searchQuickRows> = [];
  let active = -1;
  let loaded = false;
  let localized = false;
  let choosing = false;
  let shortcut = '';
  let activation = false;
  let sourceWindowId: number | undefined;

  const close = () => { port.postMessage({ type: 'close' }); };
  const select = (index: number, scroll = false) => {
    list.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
    active = index;
    const option = document.getElementById('option-' + active);
    if (!option) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  };

  function choose(restoreGroup: boolean) {
    const item = visible[active];
    if (!item || choosing || !document.hasFocus()) return;
    choosing = true;
    actions.hidden = true;
    status.textContent = t('quickSearch.opening');
    port.postMessage({ type: 'choose', index: item.index, restoreGroup });
  }

  function render() {
    actions.hidden = true;
    visible = searchQuickRows(index, input.value);
    const empty = !input.value.trim();
    const sections = empty
      ? [
        { title: t('quickSearch.recentTabs'), rows: visible.filter(item => item.row.kind === 'open'), start: 0 },
        { title: t('quickSearch.recentGroups'), rows: visible.filter(item => item.row.kind === 'group'),
          start: visible.filter(item => item.row.kind === 'open').length },
      ]
      : [{ title: t('quickSearch.results'), rows: visible, start: 0 }];

    const children = sections.flatMap(({ title, rows, start }) => {
      if (!rows.length) return [];
      const section = document.createElement('div');
      const heading = document.createElement('div');
      heading.id = 'section-' + start;
      heading.className = 'section-label';
      heading.textContent = title;
      section.setAttribute('role', 'group');
      section.setAttribute('aria-labelledby', heading.id);
      section.append(heading);
      rows.forEach(({ row }, offset) => {
        const position = start + offset;
        const option = renderRow(row, position, input.value);
        option.addEventListener('pointerdown', event => event.preventDefault());
        option.addEventListener('click', event => {
          if (!event.isTrusted) return;
          select(position);
          choose((event.ctrlKey || event.metaKey) && row.kind === 'group');
        });
        section.append(option);
      });
      return [section];
    });
    list.replaceChildren(...children);
    list.hidden = !visible.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    status.textContent = loaded
      ? visible.length ? '' : t(empty ? 'quickSearch.empty' : 'quickSearch.noResults')
      : t('quickSearch.loading');
    list.scrollTop = 0;
    select(visible.length ? 0 : -1);
  }

  port.onMessage.addListener((message: SearchResponse) => {
    if (message.type === 'ready') {
      sourceWindowId = message.sourceWindowId;
      document.body.classList.toggle('popup', popup);
      document.body.hidden = false;
      activation = true;
      input.focus();
      void ThemeManager.initializeTheme();
      void initI18n().then(() => {
        localized = true;
        setDocumentTitle('quickSearch.title');
        input.placeholder = t('quickSearch.placeholder');
        input.setAttribute('aria-label', t('quickSearch.title'));
        list.setAttribute('aria-label', t('quickSearch.results'));
        footer.textContent = t('quickSearch.keys');
        if (!choosing) render();
      });
    } else if (message.type === 'rows') {
      index = indexQuickSearch(message.rows);
      shortcut = message.shortcut;
      loaded = true;
      if (localized) render();
    } else {
      choosing = false;
      status.textContent = message.type === 'addresses'
        ? [
          ...new Set(message.failures.map(failure => t('feedback.savedAddress.' + failure.reason))),
          ...(message.groupingFailed ? [t('quickSearch.groupingFailed')] : []),
        ].join(' ')
        : t(message.type === 'groupingFailed' ? 'quickSearch.groupingFailed' : 'quickSearch.failed');
      if (message.type === 'addresses') {
        const copy = actionButton(t('feedback.savedAddress.copy'), () => {
          const urls = [...new Set(message.failures.map(failure => failure.url))].join('\n');
          void navigator.clipboard.writeText(urls).catch(() => { status.textContent = t('feedback.savedAddress.copyFailed'); });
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
  port.onDisconnect.addListener(() => { document.body.hidden = true; });

  input.addEventListener('input', () => { if (localized && !choosing) render(); });
  document.addEventListener('keydown', event => {
    if (!activation || !event.isTrusted) return;
    event.stopPropagation();
    const key = event.key;
    if (event.isComposing) return;
    const chord = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Command', key.toUpperCase()]
      .filter(Boolean).join('+');
    if (key === 'Escape' || chord === shortcut) {
      event.preventDefault();
      close();
    } else if (key === 'Tab') {
      event.preventDefault();
      const targets = [input, ...(!actions.hidden ? Array.from(actions.querySelectorAll('button')) : [])];
      const current = targets.findIndex(target => target === document.activeElement);
      targets[(current + (event.shiftKey ? -1 : 1) + targets.length) % targets.length].focus();
    } else if (event.target === input && ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter'].includes(key)) {
      event.preventDefault();
      if (!visible.length || choosing) return;
      if (key === 'Enter') choose((event.ctrlKey || event.metaKey) && visible[active]?.row.kind === 'group');
      else select(key === 'Home' ? 0 : key === 'End' ? visible.length - 1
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

function actionButton(label: string, run: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', event => { if (event.isTrusted) run(); });
  return button;
}

function renderRow(row: SearchRow, position: number, query: string) {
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
  option.append(icon, label, source);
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
