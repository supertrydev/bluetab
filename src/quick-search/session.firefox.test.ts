import { BrainDumpService } from '@/services/brain-dump-service';
import { Storage } from '@/utils/storage';
import { ArchiveStorageService } from '@/utils/archive-storage';
import type { QuickSearchProductActions } from './choices';
import { createQuickSearchSession } from './session';
import type { SearchResponse } from './protocol';

jest.mock('@/platform/browser-target', () => ({ ...jest.requireActual('@/platform/browser-target'), IS_FIREFOX: true }));

const note = { id: 'note', text: 'Buy milk', createdAt: 0 };

async function chooseNote(showSidePanelInManager: boolean, opened: boolean) {
  const url = chrome.runtime.getURL('src/newtab/app.html');
  const source = { id: 1, windowId: 10, index: 0, url, title: 'New tab', active: true, incognito: false } as chrome.tabs.Tab;
  Object.assign(chrome, {
    commands: { getAll: jest.fn(async () => []) },
    permissions: { contains: jest.fn(async () => false) },
    sidebarAction: { isOpen: jest.fn(async () => false) },
    windows: { update: jest.fn(async () => ({})) },
  });
  Object.assign(chrome.tabs, {
    query: jest.fn(async () => [source]), get: jest.fn(async () => source), update: jest.fn(async () => source),
  });
  jest.spyOn(Storage, 'get').mockImplementation(async key => key === 'settings' ? { showSidePanelInManager } as never : null);
  jest.spyOn(Storage, 'getSettings').mockResolvedValue({ theme: 'system' } as never);
  jest.spyOn(Storage, 'atomicUpdate').mockResolvedValue(undefined as never);
  jest.spyOn(BrainDumpService, 'isEnabled').mockResolvedValue(true);
  jest.spyOn(BrainDumpService, 'list').mockResolvedValue([note]);
  jest.spyOn(BrainDumpService, 'getEntry').mockResolvedValue(note);
  jest.spyOn(ArchiveStorageService, 'getArchives').mockResolvedValue({ archives: {}, metadata: {} } as never);
  const work: Promise<void>[] = [];
  const messages: SearchResponse[] = [];
  const session = createQuickSearchSession({ source, product: {} as QuickSearchProductActions, close: jest.fn(),
    active: () => true, busy: jest.fn(), inline: true, send: message => messages.push(message), trackWork: item => work.push(item()) });
  session.refresh();
  session.receive({ type: 'query', text: '', revision: 1 });
  await Promise.all(work);
  const row = messages.flatMap(message => message.type === 'rows' ? message.rows : []).find(item => item.kind === 'note')!;
  session.receive({ type: 'choose', index: row.index, revision: 1, sidebar: opened });
  await Promise.all(work);
  session.dispose();
  return row;
}

beforeEach(() => jest.clearAllMocks());

it('keeps the new tab page when the page could open the sidebar', async () => {
  expect(await chooseNote(false, true)).toMatchObject({ sidebar: true });
  expect(chrome.tabs.update).not.toHaveBeenCalled();
  expect(chrome.storage.session.set).toHaveBeenCalledWith({ 'brainDumpFocus:10': { entryId: 'note', requestedAt: expect.any(Number) } });
});

it('uses the manager when Firefox refused the sidebar', async () => {
  await chooseNote(false, false);
  expect(chrome.tabs.update).toHaveBeenCalledWith(1, { url: expect.stringMatching(/\/src\/options\/index\.html$/) });
});

it('does not ask for the sidebar when the panel is kept in the manager', async () => {
  expect(await chooseNote(true, false)).not.toHaveProperty('sidebar');
});
