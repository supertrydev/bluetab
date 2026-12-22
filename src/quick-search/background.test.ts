import { NEW_TAB_FOCUS } from '@/newtab/identity';
import { registerQuickSearch, toggleQuickSearch } from './background';
import { BrainDumpService } from '@/services/brain-dump-service';
import { FocusService } from '@/services/focus-service';
import { HardFocusService } from '@/services/hard-focus-service';
import { PomodoroService } from '@/services/pomodoro-service';
import { Storage } from '@/utils/storage';
import { ArchiveStorageService } from '@/utils/archive-storage';
import type { ArchivedGroup } from '@/types/archive';
import type { TabGroup } from '@/types/models';
import { performChoice, resolveTarget, type QuickSearchProductActions } from './choices';
import { candidate } from './targets';
import { loadCoreRows, loadHistory, loadLateRows, missingReferences, queryCandidates } from './sources';
import { defaultQuickSearchSettings, referenceKey } from './preferences';
import { createQuickSearchSession } from './session';
import type { SearchResponse, SearchRow } from './protocol';

const makeTab = (id: number, extra: Partial<chrome.tabs.Tab> = {}) => ({
  id, windowId: 10, index: id, url: 'https://tab.test/' + id, title: 'Tab ' + id,
  pinned: false, active: id === 1, incognito: false, ...extra,
} as chrome.tabs.Tab);

const origin = makeTab(1);
const group: TabGroup = { id: 'group', name: 'Group', notes: 'Secret group notes', created: 0, modified: 0, tabs: [
  { id: 'saved', groupId: 'group', url: 'https://saved.test/', title: 'Secret saved tab', timestamp: 1 },
] };
const archive: ArchivedGroup = {
  id: 'archive', originalGroup: group, metadata: { archivedDate: 0, accessCount: 0, restoredCount: 0 },
  protection: { passwordProtected: false }, version: '1',
};

let tabs: chrome.tabs.Tab[];
let groups: TabGroup[];
let archives: ArchivedGroup[];
const product: QuickSearchProductActions = {
  saveAll: jest.fn(), saveTab: jest.fn(), saveLeft: jest.fn(), saveRight: jest.fn(), saveOthers: jest.fn(),
  saveToGroup: jest.fn(), saveLink: jest.fn(), restoreLast: jest.fn(), capture: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  tabs = [origin];
  groups = [];
  archives = [];
  Object.assign(chrome.tabs, {
    query: jest.fn(async () => tabs),
    get: jest.fn(async (id: number) => {
      const tab = tabs.find(tab => tab.id === id);
      if (!tab) throw new Error('Missing tab');
      return tab;
    }),
    create: jest.fn(async () => ({})),
    update: jest.fn(async () => ({})),
    remove: jest.fn(async () => {}),
  });
  Object.assign(chrome, {
    commands: { getAll: jest.fn(async () => [{ name: 'quick-search', shortcut: 'Alt+K' }]) },
    permissions: { contains: jest.fn(async () => true), request: jest.fn(async () => true) },
    history: { search: jest.fn(async () => [{ url: 'https://history.test/', title: 'History page' }]), getVisits: jest.fn(async () => []) },
    windows: { update: jest.fn(async () => ({})) },
  });
  jest.spyOn(Storage, 'get').mockImplementation(async key => key === 'groups' ? groups as never : null);
  jest.spyOn(Storage, 'getSettings').mockResolvedValue({ theme: 'system' } as Awaited<ReturnType<typeof Storage.getSettings>>);
  jest.spyOn(BrainDumpService, 'isEnabled').mockResolvedValue(true);
  jest.spyOn(BrainDumpService, 'list').mockResolvedValue([]);
  jest.spyOn(FocusService, 'getState').mockResolvedValue({ isActive: false, activatedAt: 0 });
  jest.spyOn(HardFocusService, 'getState').mockResolvedValue({ isActive: false, activatedAt: 0, domainMode: false });
  jest.spyOn(PomodoroService, 'getState').mockResolvedValue({ isActive: false } as Awaited<ReturnType<typeof PomodoroService.getState>>);
  jest.spyOn(ArchiveStorageService, 'getArchives').mockImplementation(async () => ({
    archives: Object.fromEntries(archives.map(item => [item.id, item])),
    metadata: { totalArchives: archives.length, totalSizeBytes: 0, version: '1' },
  }));
  jest.spyOn(ArchiveStorageService, 'getArchive').mockImplementation(async id => archives.find(item => item.id === id) ?? null);
});

afterEach(() => jest.restoreAllMocks());

it('projects only same-privacy live tabs and blocks private choices forged with a normal target', async () => {
  const privateSource = makeTab(2, { incognito: true, windowId: 20 });
  tabs.push(privateSource);
  groups = [group];
  expect((await loadCoreRows(privateSource)).rows.map(item => item.target)).toEqual([{ kind: 'open', tabId: 2 }]);
  expect((await loadCoreRows(origin)).rows.map(item => item.target)).not.toContainEqual({ kind: 'open', tabId: 2 });
  const normal = candidate({ kind: 'open', tabId: 1 }, 'Normal');
  expect(await performChoice(normal, privateSource, product, new Map(), 'closeTab')).toEqual({ response: { type: 'failed' } });
  expect(await resolveTarget({ kind: 'saved', groupId: 'group', tabId: 'saved' }, privateSource)).toBeUndefined();
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
});

it('omits protected group content and rechecks a saved tab and archive when chosen', async () => {
  groups = [{ ...group, locked: true }];
  archives = [{ ...archive, protection: { passwordProtected: true } }, { ...archive, id: 'locked', originalGroup: groups[0] }];
  const core = await loadCoreRows(origin);
  const late = await loadLateRows(defaultQuickSearchSettings());
  expect(JSON.stringify([core.rows, late.rows])).not.toContain('Secret');
  const locked = core.rows.find(item => item.row.kind === 'group')!;
  expect(locked.row).toMatchObject({ title: 'Group', locked: true });
  expect(await performChoice(locked, origin, product, new Map(), 'restoreGroup')).toEqual({ response: { type: 'failed' } });
  expect(await performChoice(locked, origin, product, new Map(), 'copyGroup')).toEqual({ response: { type: 'failed' } });
  expect(await resolveTarget({ kind: 'saved', groupId: 'group', tabId: 'saved' }, origin)).toBeUndefined();
  expect(await resolveTarget({ kind: 'archivedTab', archiveId: 'archive', tabId: 'saved' }, origin)).toBeUndefined();

  groups = [group];
  const saved = (await loadCoreRows(origin)).rows.find(item => item.row.kind === 'saved')!;
  groups = [];
  expect(await performChoice(saved, origin, product, new Map())).toEqual({ response: { type: 'failed' } });
  expect(chrome.tabs.create).not.toHaveBeenCalled();
});

it('follows the remove setting but keeps a favourite, and uses the original window', async () => {
  groups = [group];
  const target = { kind: 'saved', groupId: 'group', tabId: 'saved' } as const;
  const saved = candidate(target, 'Saved', '', 0, { favorite: true });
  jest.spyOn(Storage, 'get').mockImplementation(async key => {
    if (key === 'settings') return { restoreBehavior: 'removeFromList' } as never;
    return key === 'groups' ? groups as never : null;
  });
  const write = jest.spyOn(Storage, 'set').mockResolvedValue();
  expect(await performChoice(saved, origin, product, new Map(), 'openBackground')).toMatchObject({ response: { type: 'done' } });
  expect(chrome.tabs.create).toHaveBeenCalledWith({ windowId: 10, url: group.tabs[0].url, active: false });
  expect(write).not.toHaveBeenCalledWith('groups', expect.anything());

  expect(await performChoice(candidate(target, 'Saved'), origin, product, new Map(), 'openBackground'))
    .toMatchObject({ response: { type: 'done' }, refresh: true });
  expect(write).toHaveBeenCalledWith('groups', expect.anything());
});

it('checks the Hard Focus lock again when a previously visible button is used', async () => {
  const item = candidate({ kind: 'command', id: 'stopPomodoro' }, 'Stop timer');
  jest.spyOn(PomodoroService, 'getState').mockResolvedValue({ isActive: true } as Awaited<ReturnType<typeof PomodoroService.getState>>);
  jest.spyOn(HardFocusService, 'getState').mockResolvedValue({ isActive: true, activatedAt: 1, domainMode: false });
  const stop = jest.spyOn(PomodoroService, 'stop').mockResolvedValue();
  expect(await performChoice(item, origin, product, new Map(), 'run')).toEqual({ response: { type: 'failed' } });
  expect(stop).not.toHaveBeenCalled();
});

it('identifies dead favourites without dropping a protected reference or an address', async () => {
  groups = [{ ...group, locked: true }];
  const settings = defaultQuickSearchSettings();
  settings.references = [
    referenceKey('saved', 'group', 'saved'), referenceKey('saved', 'deleted-group', 'tab'),
    referenceKey('note', 'deleted-note'), referenceKey('address', 'https://tab.test/'),
  ].map(key => ({ key, title: 'Reference', favorite: true, shortName: '' }));
  const core = await loadCoreRows(origin);
  const late = await loadLateRows(settings);
  expect(missingReferences(settings, core, late)).toEqual([
    referenceKey('saved', 'deleted-group', 'tab'), referenceKey('note', 'deleted-note'),
  ]);
});

it('queries history for typed text only, caps it, and drops it when permission is removed', async () => {
  expect(await loadHistory('')).toEqual([]);
  expect(chrome.history.search).not.toHaveBeenCalled();
  expect(await loadHistory('history')).toHaveLength(1);
  expect(chrome.history.search).toHaveBeenCalledWith({ text: 'history', maxResults: 30, startTime: 0 });
  (chrome.permissions.contains as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await loadHistory('history')).toEqual([]);
});

it('builds note candidates from the query and ignores arbitrary action values', async () => {
  const [note] = queryCandidates('+ buy milk', undefined, defaultQuickSearchSettings(), true);
  expect(await performChoice(note, origin, product, new Map(), 'searchWeb')).toEqual({ response: { type: 'failed' } });
  await performChoice(note, origin, product, new Map(), 'saveNote', 'other text');
  expect(product.capture).toHaveBeenCalledWith('buy milk', origin);
});

it('waits for the first paint before loading heavy sources and sends no target identifiers', async () => {
  groups = [group];
  const work: Promise<void>[] = [];
  const messages: SearchResponse[] = [];
  const session = createQuickSearchSession({ source: origin, product, close: jest.fn(), active: () => true, busy: jest.fn(),
    send: message => messages.push(message), trackWork: workItem => work.push(workItem()) });
  session.refresh();
  await Promise.all(work);
  expect(ArchiveStorageService.getArchives).not.toHaveBeenCalled();
  const rows = messages.find(message => message.type === 'rows');
  expect(rows).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ kind: 'saved', index: expect.any(Number) })]) });
  expect(JSON.stringify(rows)).not.toMatch(/tabId|groupId|target|savedId/);
  session.receive({ type: 'painted' });
  await Promise.all(work);
  expect(ArchiveStorageService.getArchives).toHaveBeenCalledTimes(1);
  session.dispose();
});

it('only allows detaching a page from a real capture candidate', async () => {
  const [note] = queryCandidates('+ milk', undefined, defaultQuickSearchSettings(), true);
  await performChoice(note, origin, product, new Map(), 'saveNoteWithoutPage');
  expect(product.capture).toHaveBeenCalledWith('milk', origin, true);
  const [web] = queryCandidates('other', undefined, defaultQuickSearchSettings(), false);
  expect(await performChoice(web, origin, product, new Map(), 'saveNoteWithoutPage')).toEqual({ response: { type: 'failed' } });
  expect(product.capture).toHaveBeenCalledTimes(1);
});

it('confirms in-place changes and refreshes toggle actions', async () => {
  const row = (await loadCoreRows(origin)).rows.find(item => item.target.kind === 'open')!;
  expect(await performChoice(row, origin, product, new Map(), 'pin'))
    .toMatchObject({ response: { type: 'done', label: 'updated' }, refresh: true });
  expect(chrome.tabs.update).toHaveBeenCalledWith(origin.id, { pinned: true });
});

it('waits for the history filter to finish before returning a fallback for Enter', async () => {
  jest.useFakeTimers();
  const prefs = { ...defaultQuickSearchSettings(), history: true };
  jest.spyOn(Storage, 'get').mockImplementation(async key => key === 'quickSearchSettings' ? prefs as never : null);
  const work: Promise<void>[] = [];
  const messages: SearchResponse[] = [];
  const session = createQuickSearchSession({ source: origin, product, close: jest.fn(), active: () => true, busy: jest.fn(),
    send: message => messages.push(message), trackWork: workItem => work.push(workItem()) });
  try {
    session.refresh();
    await Promise.all(work);
    session.receive({ type: 'painted' });
    await Promise.all(work);
    session.receive({ type: 'query', text: 'history', filter: 'history', revision: 1 });
    expect(messages.some(message => message.type === 'queryRows')).toBe(false);
    await jest.advanceTimersByTimeAsync(200);
    await Promise.all(work);
    expect(messages.find(message => message.type === 'queryRows')).toMatchObject({
      rows: expect.arrayContaining([expect.objectContaining({ kind: 'history' })]),
    });
  } finally {
    session.dispose();
    jest.useRealTimers();
  }
});

const inlineUrl = chrome.runtime.getURL('src/newtab/app.html');

function makePort(sender: chrome.runtime.MessageSender) {
  return {
    name: 'bluetab:quick-search-inline', sender,
    disconnect: jest.fn(), postMessage: jest.fn(),
    onDisconnect: { addListener: jest.fn() },
    onMessage: { addListener: jest.fn() },
  };
}

function registerPorts() {
  const listener = jest.fn();
  const work: Promise<void>[] = [];
  Object.assign(chrome.runtime, { onConnect: { addListener: listener } });
  Object.assign(chrome.permissions, { onRemoved: { addListener: jest.fn() } });
  Object.assign(chrome.windows, { onRemoved: { addListener: jest.fn() }, onFocusChanged: { addListener: jest.fn() } });
  registerQuickSearch(task => work.push(task()), product);
  return {
    connect: (port: ReturnType<typeof makePort>) => listener.mock.calls[0][0](port),
    flush: async () => { await Promise.all(work); },
  };
}

it.each([
  { frameId: 1 }, { frameId: undefined }, { id: 'other' }, { tab: undefined }, { tab: { incognito: true, id: 1 } },
  { url: inlineUrl + '?test' }, { url: inlineUrl + '#test' }, { url: 'https://unrelated.test' },
])('rejects an invalid inline port sender (%j)', changes => {
  const { connect } = registerPorts();
  const port = makePort({ id: chrome.runtime.id, url: inlineUrl, frameId: 0, tab: origin, ...changes } as chrome.runtime.MessageSender);
  connect(port);
  expect(port.disconnect).toHaveBeenCalledTimes(1);
  expect(port.onMessage.addListener).not.toHaveBeenCalled();
});

it('serves two inline tabs independently, excludes both from results, and still permits Alt+K', async () => {
  const { connect, flush } = registerPorts();
  const first = makeTab(2, { url: inlineUrl });
  const second = makeTab(3, { url: inlineUrl });
  tabs.push(first, second);
  const ports = [first, second].map((tab, position) => makePort({
    // The first tab was opened with the focus marker; Chrome keeps reporting it.
    id: chrome.runtime.id, url: inlineUrl + (position ? '' : '#focus-search'), frameId: 0, tab,
  }));
  ports.forEach(connect);
  await flush();

  for (const [position, port] of ports.entries()) {
    expect(port.disconnect).not.toHaveBeenCalled();
    const messages: SearchResponse[] = port.postMessage.mock.calls.map(([message]) => message);
    expect(messages.flatMap(message => message.type === 'rows' ? message.rows : []).filter(row => row.kind === 'open'))
      .toEqual([expect.objectContaining({ url: origin.url })]);
    expect(messages.flatMap(message => message.type === 'rows' ? message.rows : []).map(row => row.label))
      .not.toContain('command.saveTab');
    port.onMessage.addListener.mock.calls[0][0]({ type: 'query', text: 'search ' + position, revision: 1 });
    expect(port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'queryRows',
      rows: expect.arrayContaining([expect.objectContaining({ kind: 'web', title: 'search ' + position })]),
    }));
  }

  chrome.runtime.sendMessage = jest.fn().mockResolvedValue(undefined);
  await toggleQuickSearch(first);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: NEW_TAB_FOCUS, tabId: first.id });

  Object.assign(chrome.windows, {
    get: jest.fn().mockResolvedValue({ width: 800, height: 700 }),
    create: jest.fn().mockRejectedValue(new Error('Stop after checking popup attempt')),
  });
  await toggleQuickSearch(origin, true);
  expect(chrome.windows.create).toHaveBeenCalledTimes(1);

  ports[0].onDisconnect.addListener.mock.calls[0][0]();
  const count = ports[0].postMessage.mock.calls.length;
  ports[0].onMessage.addListener.mock.calls[0][0]({ type: 'query', text: 'disconnected', revision: 2 });
  expect(ports[0].postMessage).toHaveBeenCalledTimes(count);
  expect(ports[1].disconnect).not.toHaveBeenCalled();
});

it('replaces the new tab for web, address, saved tab and the manager group page', async () => {
  const source = makeTab(2, { url: inlineUrl });
  tabs.push(source);
  groups = [group];
  Object.assign(chrome, { search: { query: jest.fn().mockResolvedValue(undefined) } });
  jest.spyOn(Storage, 'get').mockImplementation(async key => {
    if (key === 'settings') return { restoreBehavior: 'removeFromList', groupMemoryEnabled: false } as never;
    return key === 'groups' ? groups as never : null;
  });
  const write = jest.spyOn(Storage, 'set').mockResolvedValue();
  for (const target of [
    { kind: 'web', text: 'look it up' }, { kind: 'address', url: 'https://typed.test/', title: 'typed.test' },
    { kind: 'saved', tabId: 'saved', groupId: 'group' }, { kind: 'group', id: 'group' },
  ] as const) {
    expect(await performChoice(candidate(target, 'Result'), source, product, new Map())).toMatchObject({ learn: true });
  }
  expect(chrome.search.query).toHaveBeenCalledWith({ text: 'look it up', tabId: 2 });
  expect(chrome.tabs.update).toHaveBeenCalledWith(2, { url: 'https://typed.test/' });
  expect(chrome.tabs.update).toHaveBeenCalledWith(2, { url: group.tabs[0].url });
  expect(chrome.tabs.update).toHaveBeenCalledWith(2, { url: chrome.runtime.getURL('src/options/index.html?group=group') });
  expect(write).toHaveBeenCalledWith('groups', []);
  expect(chrome.tabs.create).not.toHaveBeenCalled();
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
});

it('keeps the new tab for background opens or when it is the only tab in its window', async () => {
  jest.spyOn(Storage, 'set').mockResolvedValue();
  const source = makeTab(2, { url: inlineUrl });
  tabs.push(source);
  groups = [group];
  const saved = candidate({ kind: 'saved', tabId: 'saved', groupId: 'group' }, 'Saved', '', 0, { favorite: true });
  await performChoice(saved, source, product, new Map(), 'openBackground');
  expect(chrome.tabs.create).toHaveBeenCalledWith({ url: group.tabs[0].url, windowId: 10, active: false });
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  const target = candidate({ kind: 'open', tabId: 1 }, 'Open tab');
  await performChoice(target, source, product, new Map());
  expect(chrome.tabs.remove).toHaveBeenCalledWith(2);
  jest.mocked(chrome.tabs.remove).mockClear();
  jest.mocked(chrome.tabs.query).mockResolvedValue([source]);
  await performChoice(target, source, product, new Map());
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
});

it('rejects stale query revisions and source-tab commands in inline mode', async () => {
  const source = makeTab(2, { url: inlineUrl });
  tabs.push(source);
  const { connect, flush } = registerPorts();
  const port = makePort({ id: chrome.runtime.id, url: inlineUrl, frameId: 0, tab: source });
  connect(port);
  await flush();
  const receive = port.onMessage.addListener.mock.calls[0][0];
  receive({ type: 'query', text: 'test', revision: 1 });
  const messages = port.postMessage.mock.calls;
  const last = messages[messages.length - 1][0] as Extract<SearchResponse, { type: 'queryRows' }>;
  const index = last.rows.find(row => row.kind === 'web')!.index;
  receive({ type: 'choose', index, revision: 0 });
  await flush();
  expect(port.disconnect).not.toHaveBeenCalled();
  expect(await performChoice(candidate({ kind: 'command', id: 'pinTab' }, 'Pin'), source, product, new Map()))
    .toEqual({ response: { type: 'failed' } });
  expect(chrome.tabs.update).not.toHaveBeenCalled();
});

describe('opening Brain Dump', () => {
  const note = { id: 'note', text: 'Buy milk', createdAt: 0 };
  const open = jest.fn(async () => {});

  async function choose(settings: object, source: chrome.tabs.Tab, matches: (row: SearchRow) => boolean) {
    jest.spyOn(Storage, 'get').mockImplementation(async key => key === 'settings' ? settings as never : null);
    jest.spyOn(BrainDumpService, 'list').mockResolvedValue([note]);
    jest.spyOn(BrainDumpService, 'getEntry').mockResolvedValue(note);
    jest.spyOn(Storage, 'atomicUpdate').mockResolvedValue(undefined as never);
    Object.assign(chrome, { sidePanel: { open } });
    jest.mocked(chrome.tabs.create).mockResolvedValue({ id: 32 } as never);
    tabs = [source];
    const work: Promise<void>[] = [];
    const messages: SearchResponse[] = [];
    const close = jest.fn();
    const session = createQuickSearchSession({ source, product, close, active: () => true, busy: jest.fn(), inline: true,
      send: message => messages.push(message), trackWork: item => work.push(item()) });
    session.refresh();
    session.receive({ type: 'query', text: '', revision: 1 });
    await Promise.all(work);
    const row = messages.flatMap(message => message.type === 'rows' ? message.rows : []).find(matches)!;
    session.receive({ type: 'choose', index: row.index, revision: 1 });
    const openedAtOnce = open.mock.calls.length;
    await Promise.all(work);
    session.dispose();
    return { openedAtOnce, close, last: messages[messages.length - 1] };
  }

  it.each([
    ['command', (row: SearchRow) => row.label === 'command.brainDump', undefined],
    ['note', (row: SearchRow) => row.kind === 'note', 'note'],
  ])('uses the browser side panel for the %s while the manager has none', async (_name, matches, entryId) => {
    const { openedAtOnce, close } = await choose({ showSidePanelInManager: false }, origin, matches);
    expect(openedAtOnce).toBe(1);
    expect(open).toHaveBeenCalledWith({ windowId: 10 });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(chrome.storage.session.set).toHaveBeenCalledWith({
      'brainDumpFocus:10': { entryId, requestedAt: expect.any(Number) },
    });
    expect(close).toHaveBeenCalled();
  });

  it('uses the manager when its side panel is on', async () => {
    await choose({ showSidePanelInManager: true }, origin, row => row.kind === 'note');
    expect(open).not.toHaveBeenCalled();
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({
      url: expect.stringMatching(/\/src\/options\/index\.html$/),
    }));
    expect(chrome.storage.session.set).toHaveBeenCalledWith({
      'managerBrainDumpFocus:32': { entryId: 'note', requestedAt: expect.any(Number) },
    });
  });

  it('uses the open manager instead of a second one', async () => {
    const source = makeTab(1, { url: chrome.runtime.getURL('src/options/index.html') + '#project=a' });
    await choose({ showSidePanelInManager: true }, source, row => row.kind === 'note');
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(chrome.storage.session.set).toHaveBeenCalledWith({
      'managerBrainDumpFocus:1': { entryId: 'note', requestedAt: expect.any(Number) },
    });
  });

  it('leaves the new tab page open beside the panel', async () => {
    const source = makeTab(1, { url: chrome.runtime.getURL('src/newtab/app.html') });
    const { close, last } = await choose({}, source, row => row.kind === 'note');
    expect(open).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.update).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(last).toEqual({ type: 'opened' });
  });
});
