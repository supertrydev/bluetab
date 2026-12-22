import { initI18n, setDocumentTitle, t } from '@/i18n';
import { ThemeManager } from '@/utils/theme';
import type { SearchAction, SearchRequest, SearchResponse, SearchRow } from './protocol';
import { indexQuickSearch } from './search';
import type { Filter } from './query';
import { openFirefoxSidebar } from '@/platform/extension-platform';
import { createInlinePort } from './inline-port';
import { actionShortcuts, shortcutAction } from './shortcuts';
import { createList } from './list';
import { button, formatNumber, keys, label, translated } from './rows';
import { actions, box, input, note, renderView, status, type Menu } from './view';

export function mountSearch(port?: chrome.runtime.Port, earlyKeys: string[] = []) {
  const inline = !port;
  const popup = window.top === window;
  const connection = inline ? createInlinePort(receive, resetInline) : undefined;
  const send = (request: SearchRequest) => port ? port.postMessage(request) : connection!.send(request);
  const close = () => send({ type: 'close' });
  const list = createList(input);
  let base: ReturnType<typeof indexQuickSearch> = [];
  let dynamic: typeof base = [];
  let initial: SearchRow[] = [];
  let commandsLoaded = false;
  let loaded = false;
  let localized = false;
  let choosing = false;
  let shortcut = '';
  let activation = inline;
  let privateWindow = false;
  let sources: Extract<SearchResponse, { type: 'sources' }> | undefined;
  let settings: SearchRow | undefined;
  let notesEnabled = false;
  let filter: Filter | undefined;
  let picking = false;
  let menu: Menu | undefined;
  let waitingMenu: SearchRow | undefined;
  let editingName = false;
  let actionFilter = '';
  let writing = false;
  let detached = false;
  let revision = 0;
  let receivedRevision = 0;
  let receivedLast: number | undefined;
  let pendingEnter: string | undefined;
  let feedback = '';
  let undo = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let paintSent = false;
  let settled = false;
  let movedSelection = false;
  let queuedKeys = earlyKeys;
  let earlyRows: SearchResponse | undefined;
  let initializing: Promise<unknown> | undefined;
  const home = document.getElementById('newtab-home');

  function initializeInline() {
    initializing ??= initI18n().then(() => {
      localized = true;
      base = indexQuickSearch(initial.map(translated));
      initial = [];
      if (earlyRows) receive(earlyRows);
      earlyRows = undefined;
      document.getElementById('results')!.setAttribute('aria-label', label('results'));
      refresh();
      if (writing && document.activeElement === input) note.focus();
    });
  }

  function resetInline() {
    if (menu) input.value = menu.query;
    menu = waitingMenu = undefined;
    editingName = false;
    base = dynamic = [];
    initial = [];
    settings = sources = earlyRows = undefined;
    loaded = commandsLoaded = choosing = settled = undo = false;
    receivedRevision = 0;
    pendingEnter = undefined;
    queuedKeys = [];
    feedback = '';
    clearTimeout(timer);
    actions.hidden = true;
    render(true);
  }

  function showHome() {
    const show = !input.value.trim() && !filter && !writing && !picking && !menu && !undo;
    if (home) home.hidden = !show;
    return show;
  }

  function queryText() {
    return writing ? '+ ' + note.value : input.value;
  }

  function queryInline() {
    initializeInline();
    send({ type: 'query', text: queryText(), filter, revision: ++revision });
  }

  function inlineReady() {
    return localized && settled && receivedRevision === revision;
  }


  function requestChoice(row: SearchRow, action?: string, value?: string) {
    if ((inline && !inlineReady()) || choosing || row.index === undefined || !document.hasFocus()) return;
    choosing = true;
    status.textContent = label('opening');
    const request = { type: 'choose' as const, index: row.index, action, value, ...(inline && { revision }) };
    if (row.sidebar && (!action || action === 'showNote' || action === 'run')) {
      void openFirefoxSidebar().then(sidebar => send({ ...request, sidebar }));
    } else send(request);
  }

  function updateQuery(clearKeys = true) {
    if (clearKeys) queuedKeys = [];
    movedSelection = false;
    waitingMenu = pendingEnter = undefined;
    feedback = '';
    clearTimeout(timer);
    undo = false;
    actions.hidden = true;
    if (!menu && !picking) {
      dynamic = [];
      receivedLast = undefined;
      if (!inline) send({ type: 'query', text: queryText(), filter, revision: ++revision });
      else if (connection?.connected || !showHome()) queryInline();
    } else if (inline && !connection?.connected) queryInline();
    if (!inline || localized) render(true);
  }

  function setFilter(kind?: Filter, retain = false) {
    filter = kind;
    picking = false;
    if (!retain) input.value = '';
    updateQuery();
    input.focus();
  }

  function write(text = '') {
    writing = true;
    detached = false;
    input.value = '';
    note.value = text;
    if (inline) { input.hidden = true; note.hidden = false; }
    updateQuery();
    note.focus();
  }

  function openMenu() {
    const row = list.current?.row;
    if (!row || menu || choosing || row.index === undefined) return;
    waitingMenu = row;
    send({ type: 'actions', index: row.index });
  }

  function runMenuAction(action: SearchAction) {
    if (!menu) return;
    if (action.id === 'setShortName') {
      editingName = true;
      actionFilter = input.value;
      input.value = menu.row.shortName ?? '';
      render(true);
      input.select();
      return;
    }
    requestChoice(menu.row, action.id);
  }

  function back() {
    if (editingName) {
      editingName = false;
      input.value = actionFilter;
    } else if (menu?.parent) {
      input.value = menu.parent.text;
      menu = { ...menu, actions: menu.parent.actions, parent: undefined };
    } else if (menu) {
      // Menu filtering is local. Keep the original query targets and selection.
      const { query, row } = menu;
      menu = undefined;
      input.value = query;
      feedback = '';
      actions.hidden = true;
      render();
      movedSelection = true;
      list.restore(row.index);
      input.focus();
      return true;
    } else if (writing || picking || undo) {
      writing = picking = false;
      if (inline) { input.hidden = false; note.hidden = true; }
      input.value = '';
    } else if (filter) filter = undefined;
    else return false;
    updateQuery();
    input.focus();
    return true;
  }

  function render(reset = false) {
    renderView({
      inline, paused: inline && !connection?.connected, movedSelection, home: inline && showHome(), list, base, dynamic, receivedLast, menu, filter, sources, settings, privateWindow, notesEnabled, loaded,
      writing, picking, editingName, detached, undo, feedback, setFilter, write, enter, openMenu, back, runMenuAction, requestChoice,
      pick() { picking = true; updateQuery(); input.focus(); },
      toggleAttachment() { detached = !detached; render(); },
    }, reset);
    if (!inline && loaded && localized && !paintSent) {
      paintSent = true;
      requestAnimationFrame(() => setTimeout(() => {
        if (activation) send({ type: 'painted' });
      }, 0));
    }
  }

  function enter(chord: string) {
    if (choosing || !document.hasFocus() || (inline && waitingMenu)) return;
    if (inline && !undo && !inlineReady()) {
      if (!showHome()) queueKey(chord);
      return;
    }
    if (undo) {
      clearTimeout(timer);
      choosing = true;
      send({ type: 'undo' });
      return;
    }
    if (writing && !note.value.trim()) return;
    if (!menu && !picking && (receivedRevision !== revision || !loaded || !commandsLoaded)) {
      pendingEnter = chord;
      return;
    }
    if (writing) {
      const capture = dynamic.find(entry => entry.row.kind === 'capture');
      if (capture) requestChoice(capture.row, detached ? 'saveNoteWithoutPage' : 'saveNote');
      return;
    }
    if (menu && editingName) return requestChoice(menu.row, 'setShortName', input.value);
    if (chord !== 'Enter') {
      const row = menu?.row ?? list.current?.row;
      const id = row && shortcutAction(row, chord);
      if (id && (!menu || menu.actions.some(action => action.id === id))) requestChoice(row, id);
      return;
    }
    list.current?.run();
  }

  function confirm(message: string, until?: number) {
    input.value = until || writing ? '' : menu?.query ?? input.value;
    menu = undefined;
    editingName = writing = picking = false;
    updateQuery();
    feedback = message;
    undo = !!until;
    if (undo) {
      const title = label('action.undo');
      const restore = button(title, () => enter('Enter'), title, keys('↵'));
      restore.className = 'go';
      actions.replaceChildren(restore);
      actions.hidden = false;
    }
    render();
    input.focus();
    input.select();
    timer = setTimeout(() => {
      undo = false;
      feedback = '';
      actions.hidden = true;
      render();
    }, until ? Math.max(0, until - Date.now()) : 2100);
  }

  function refresh(reset = false) {
    if (!localized || choosing) return;
    render(reset);
    if (inline && inlineReady() && queuedKeys.length) {
      const keys = queuedKeys;
      queuedKeys = [];
      for (const key of keys) runInlineKey(key);
    }
    if (pendingEnter && commandsLoaded && receivedRevision === revision && (list.length || writing && dynamic.length)) {
      const chord = pendingEnter;
      pendingEnter = undefined;
      enter(chord);
    }
  }

  function receive(message: SearchResponse) {
    switch (message.type) {
      case 'settled':
        settled = true;
        refresh();
        break;
      case 'ready':
        privateWindow = message.privateWindow;
        document.body.classList.toggle('popup', popup);
        document.body.classList.toggle('toolbar', !!message.toolbar);
        document.body.hidden = false;
        activation = true;
        input.focus();
        void ThemeManager.initializeTheme();
        void initI18n().then(() => {
          localized = true;
          setDocumentTitle('quickSearch.title');
          box.setAttribute('aria-label', label('title'));
          document.getElementById('results')!.setAttribute('aria-label', label('results'));
          base = indexQuickSearch(initial.map(translated));
          initial = [];
          if (input.value) updateQuery();
          else refresh();
        });
        break;
      case 'rows':
        if (message.replace) {
          dynamic = [];
          base = [];
          initial = [];
          settings = sources = undefined;
          if (menu) {
            input.value = menu.query;
            menu = undefined;
            editingName = false;
          }
          if (inline) settled = false;
          commandsLoaded = notesEnabled = false;
        }
        shortcut = message.shortcut ?? shortcut;
        loaded = true;
        if (message.rows.some(row => row.kind === 'command')) {
          commandsLoaded = true;
          settings = message.rows.find(row => row.label === 'command.searchSettings');
          notesEnabled = message.rows.some(row => row.label === 'command.newNote');
        }
        if (localized) base.push(...indexQuickSearch(message.rows.map(translated)));
        else initial.push(...message.rows);
        refresh();
        break;
      case 'sources':
        sources = message;
        if (filter && (filter === 'bookmarks' || filter === 'history') && !sources[filter]) setFilter(undefined, true);
        else refresh();
        break;
      case 'queryRows': {
        if (message.revision !== revision) break;
        // Rows have no titles until the language file is loaded.
        if (!localized) { earlyRows = message; break; }
        const first = receivedRevision !== message.revision;
        receivedRevision = message.revision;
        receivedLast = message.lastIndex;
        dynamic = indexQuickSearch(message.rows.map(translated));
        if (!menu && !picking) refresh(first);
        break;
      }
      case 'actions': {
        const row = menu?.row ?? waitingMenu;
        if (!row || row.index !== message.index) break;
        waitingMenu = undefined;
        choosing = false;
        const parent = menu && message.level === 'groups' ? { text: input.value, actions: menu.actions } : undefined;
        menu = { row, query: menu?.query ?? input.value, actions: message.actions, parent };
        input.value = '';
        feedback = '';
        render(true);
        input.focus();
        break;
      }
      case 'opened':
        choosing = false;
        menu = undefined;
        filter = undefined;
        input.value = '';
        updateQuery();
        break;
      case 'compose':
        menu = undefined;
        choosing = false;
        filter = undefined;
        write();
        break;
      case 'clipboard':
        void copyText(message.number ? formatNumber(message.text) : message.text, popup)
          .then(() => label('copied'), () => label('copyFailed'))
          .then(text => { choosing = false; if (activation) confirm(text); });
        break;
      case 'done':
        choosing = false;
        confirm(message.label === 'focusAccess' ? t('settings.focus.siteAccessRequired') : label(message.label), message.undoUntil);
        break;
      default:
        choosing = undo = false;
        waitingMenu = undefined;
        actions.hidden = true;
        feedback = message.type === 'addresses'
          ? [
            ...new Set(message.failures.map(failure => t('feedback.savedAddress.' + failure.reason))),
            ...(message.groupingFailed ? [label('groupingFailed')] : []),
          ].join(' ')
          : label(message.type === 'groupingFailed' ? 'groupingFailed' : 'failed');
        if (message.type === 'addresses') {
          const copy = button(t('feedback.savedAddress.copy'), () => {
            const urls = [...new Set(message.failures.map(failure => failure.url))].join('\n');
            void copyText(urls, popup).catch(() => { status.textContent = t('feedback.savedAddress.copyFailed'); });
          });
          actions.replaceChildren(copy);
          if (message.failures.some(failure => failure.reason === 'fileAccess')) {
            actions.append(button(t('feedback.savedAddress.extensionSettings'), () => send({ type: 'fileSettings' })));
          }
          actions.hidden = false;
        }
        render();
    }
  }

  port?.onMessage.addListener(receive);
  window.matchMedia('(max-width:520px)').addEventListener('change', () => refresh());
  port?.onDisconnect.addListener(() => {
    activation = false;
    clearTimeout(timer);
    document.body.hidden = true;
    if (document.body.classList.contains('toolbar')) window.close();
  });
  function readInput(clearKeys = true) {
    if (inline && !localized) initializeInline();
    // "+ buy milk": the space after the plus is typed once the note is already open.
    if (writing && /^[^\S\n]/.test(note.value)) note.value = note.value.trimStart();
    if (!writing && !menu && !picking && !filter) {
      if (input.value.startsWith('/')) {
        picking = true;
        input.value = input.value.slice(1);
      } else if (/^\+(?:\s|$)/.test(input.value) && !privateWindow && (notesEnabled || !commandsLoaded)) {
        if (!clearKeys) {
          const keys = queuedKeys;
          write(input.value.slice(1).trimStart());
          queuedKeys = keys;
          return;
        }
        return write(input.value.slice(1).trimStart());
      }
    }
    updateQuery(clearKeys);
  }

  function queueKey(key: string) {
    if (queuedKeys.length < 32) queuedKeys.push(key);
    if (!connection?.connected) queryInline();
  }

  function runInlineKey(key: string) {
    if (key === 'Ctrl+K') openMenu();
    else if (['ArrowUp', 'ArrowDown', 'Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(key)) {
      movedSelection = true;
      list.move(key);
    }
    else enter(key);
  }

  function onInput(event: Event) {
    if (!event.isTrusted || (!inline && !localized) || choosing || (event as InputEvent).isComposing) return;
    readInput();
  }
  for (const field of [note, input]) {
    field.addEventListener('input', onInput);
    field.addEventListener('compositionend', onInput);
  }
  document.addEventListener('keydown', event => {
    if (!activation || (!inline && !localized) || !event.isTrusted || !document.hasFocus()) return;
    if (inline && (!box.contains(event.target as Node) || event.key === 'Tab')) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    const key = event.key;
    const mod = event.ctrlKey || event.metaKey;
    const chord = [mod && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key.length === 1 ? key.toUpperCase() : key]
      .filter(Boolean).join('+');
    if (inline) connection?.touch();
    if (!inline && chord === shortcut.replace('Command', 'Ctrl').replace('MacCtrl', 'Ctrl')) {
      event.preventDefault();
      close();
    } else if (key === 'Escape' || key === 'Backspace' && (event.target === input || event.target === note) && !(writing ? note : input).value) {
      event.preventDefault();
      if (waitingMenu) waitingMenu = undefined;
      else if (!back() && key === 'Escape') {
        if (inline) { input.value = ''; updateQuery(); }
        else close();
      }
    } else if (key === 'Tab') {
      event.preventDefault();
      const targets = Array.from(box.querySelectorAll<HTMLElement>('input,textarea,button:not(:disabled)'))
        .filter(node => node.getClientRects().length);
      const current = targets.findIndex(target => target === document.activeElement);
      targets[(current + (event.shiftKey ? -1 : 1) + targets.length) % targets.length]?.focus();
    } else if (chord === 'Ctrl+K') {
      event.preventDefault();
      if (menu) back();
      else if (inline && !inlineReady()) { if (!showHome()) queueKey(chord); }
      else openMenu();
    } else if (Object.values(actionShortcuts).includes(chord) && !editingName && !writing && !picking && !undo) {
      event.preventDefault();
      enter(chord);
    } else if (event.target === input || event.target === note) {
      if (key === 'Enter' && !(writing && event.shiftKey)) {
        event.preventDefault();
        enter('Enter');
      } else if (!writing && !editingName && !mod && !event.shiftKey &&
        (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key) || !input.value && ['ArrowLeft', 'ArrowRight'].includes(key))) {
        if (inline && showHome()) return;
        event.preventDefault();
        if (inline && !inlineReady()) { if (!showHome()) queueKey(key); }
        else { movedSelection = true; list.move(key); }
      }
    }
  });
  if (inline) {
    input.addEventListener('click', () => {
      if (!connection?.connected && !showHome()) queryInline();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && showHome()) connection?.disconnect();
    });
    window.addEventListener('pagehide', () => connection?.disconnect());
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !localized || !changes.settings
        || changes.settings.oldValue?.language === changes.settings.newValue?.language) return;
      void initI18n().then(() => {
        if (connection?.connected) connection.disconnect();
        if (!showHome()) queryInline();
        else render();
      });
    });
    if (input.value) readInput(false);
    return;
  }
  document.body.addEventListener('click', event => {
    if (event.isTrusted && event.target === document.body) close();
  });
  window.addEventListener('blur', () => {
    if (activation && !choosing) close();
  });
}

async function copyText(text: string, popup: boolean) {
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
