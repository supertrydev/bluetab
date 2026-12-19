/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ALARM_NAMES } from '@/config/alarms';
import { initI18n } from '@/i18n';
import { BackupService } from '@/services/backup-service';
import { RSSService } from '@/services/rss-service';
import { analyzeImportFile } from '@/services/import-format-service';
import { importBlueTabBackup } from '@/services/bluetab-backup-import-service';
import { getDefaultSettings } from '@/utils/sorting';
import { ToastManager } from '@/components/Toast';
import type { TabGroup } from '@/types/models';
import type { BackupSnapshot, BackupWindow } from '@/types/productivity';
import { BackupSettings } from '../BackupSettings';
import { SessionBackupSettings } from '../SessionBackupSettings';

jest.mock('@/utils/theme', () => ({ ThemeManager: { applyTheme: jest.fn() } }));
jest.mock('@/components/Toast', () => {
  const toast = { success: jest.fn(), warning: jest.fn(), error: jest.fn() };
  return { ToastManager: { getInstance: () => toast } };
});

const group = { id: 'group', name: 'Saved group', tabs: [], created: 1, modified: 1 };
const rss = { folders: [], feeds: [], starred: [] };
let data: Record<string, unknown>;
let file: Blob | undefined;
let mount: HTMLElement;
let root: Root;

beforeEach(async () => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  data = { groups: [group], rssFolders: [], rssFeeds: [], rssArticles: {} };
  file = undefined;
  mount = document.createElement('div');
  document.body.appendChild(mount);
  root = createRoot(mount);
  chrome.runtime.getManifest = jest.fn().mockReturnValue({ version: '2.2.0' });
  Object.assign(chrome.storage.local, { onChanged: { addListener: jest.fn(), removeListener: jest.fn() } });
  (chrome.storage.local.get as jest.Mock).mockImplementation((key, callback?) => {
    const result = JSON.parse(JSON.stringify({ [key]: data[key] }));
    return callback ? callback(result) : Promise.resolve(result);
  });
  (chrome.storage.local.set as jest.Mock).mockImplementation((patch, callback) => {
    Object.assign(data, JSON.parse(JSON.stringify(patch)));
    callback();
  });
  Object.assign(URL, {
    createObjectURL: jest.fn((blob: Blob) => { file = blob; return 'blob:backup'; }),
    revokeObjectURL: jest.fn(),
  });
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await initI18n({ language: 'en' });
});

afterEach(() => {
  act(() => root.unmount());
  mount.remove();
  jest.restoreAllMocks();
});

function readDownloadedFile(): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file!);
  });
}

function button(title: string): HTMLButtonElement {
  return [...mount.querySelectorAll('button')].find(element => element.textContent?.trim() === title)!;
}

function manualBackup(groups: TabGroup[] = [group]) {
  return <BackupSettings settings={getDefaultSettings()} groups={groups} onGroupsChange={jest.fn()} onSettingsChange={jest.fn()} />;
}

it('downloads other data and names the missing section in the export warning', async () => {
  jest.spyOn(RSSService, 'exportBackup').mockRejectedValue(new Error('Feeds unavailable'));
  await act(async () => root.render(manualBackup()));
  await act(async () => button('Export Backup').click());
  const payload = JSON.parse(await readDownloadedFile());
  expect(payload).toMatchObject({ groups: [group], missingSections: ['rss'] });
  expect(payload).not.toHaveProperty('session');
  expect(ToastManager.getInstance().warning).toHaveBeenCalledWith('Backup exported with missing sections: feeds.');
  expect(ToastManager.getInstance().success).not.toHaveBeenCalled();
});

it('shows an export error and creates no file when saved groups cannot be read', async () => {
  jest.spyOn(RSSService, 'exportBackup').mockResolvedValue(rss);
  const get = (chrome.storage.local.get as jest.Mock).getMockImplementation()!;
  (chrome.storage.local.get as jest.Mock).mockImplementation((key, callback?) => {
    if (key !== 'groups') return get(key, callback);
    chrome.runtime.lastError = { message: 'Read failed' };
    callback({});
    chrome.runtime.lastError = undefined;
  });
  await act(async () => root.render(manualBackup()));
  await act(async () => button('Export Backup').click());
  expect(file).toBeUndefined();
  expect(ToastManager.getInstance().error).toHaveBeenCalledWith(expect.stringContaining('Saved groups could not be read.'));
});

const sessionWindows: BackupWindow[] = [{
  id: 10, focused: true,
  tabs: [
    { url: 'https://example.test/third', title: 'Third', pinned: false, groupId: 3, index: 4 },
    { url: 'https://example.test/pinned', title: 'Pinned', pinned: true, groupId: -1, index: 0, favicon: 'https://example.test/icon.png' },
    { url: 'https://example.test/second', title: 'Second', pinned: false, groupId: 3, index: 2 },
  ],
  tabGroups: [{ id: 3, title: 'Research', color: 'blue', collapsed: true }],
}];

function makeHistoryEntry(withSavedData = true): BackupSnapshot {
  return {
    id: 'first', timestamp: 100, windows: sessionWindows, totalTabs: 3, totalGroups: 1, sizeBytes: 100,
    savedData: withSavedData ? {
      groups: [group], brain_dump_inbox: [{ id: 'note', text: 'Saved', createdAt: 1 }],
    } : undefined,
    missingSections: withSavedData ? ['rss'] : undefined,
  };
}

async function openImport(content: string, groups?: TabGroup[]) {
  await act(async () => root.render(manualBackup(groups)));
  await act(async () => button('Import Backup').click());
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [new File([content], 'backup.json')] });
  const readAsText = FileReader.prototype.readAsText;
  await act(async () => {
    const loaded = new Promise<void>(resolve => {
      jest.spyOn(FileReader.prototype, 'readAsText').mockImplementationOnce(function (this: FileReader, blob) {
        this.addEventListener('loadend', () => resolve(), { once: true });
        readAsText.call(this, blob);
      });
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await loaded;
  });
  return document.querySelector<HTMLElement>('[role="dialog"]')!;
}

it.each(['none', 'group', 'window'] as const)('downloads a session and imports it with the "%s" choice', async action => {
  const first = makeHistoryEntry();
  data.sessionBackups = [first];
  (chrome.windows.create as jest.Mock).mockResolvedValue({ id: 50, tabs: [{ id: 51 }] });
  for (const id of [52, 53, 54]) (chrome.tabs.create as jest.Mock).mockResolvedValueOnce({ id });
  (chrome.tabs.group as jest.Mock).mockResolvedValue(55);

  await act(async () => root.render(<SessionBackupSettings />));
  expect(mount.textContent).toContain('Incomplete backup');
  await act(async () => button('Download').click());
  const content = await readDownloadedFile();
  const payload = JSON.parse(content);
  expect(payload).toMatchObject({
    formatVersion: 3, appVersion: '2.2.0', exportedAt: first.timestamp,
    session: { capturedAt: first.timestamp, windows: [{ id: 10, tabGroups: sessionWindows[0].tabGroups }] },
  });
  expect(payload.session.windows[0].tabs).toEqual(sessionWindows[0].tabs.map(({ favicon: _favicon, ...tab }) => tab));

  delete data.groups;
  const dialog = await openImport(content);
  const session = dialog.querySelector('fieldset')!;
  expect(session.textContent).toContain('Browser session');
  expect(session.textContent).toContain('Windows1');
  expect(session.textContent).toContain('Tabs3');
  expect(session.querySelector('#import-session-none')?.getAttribute('aria-checked')).toBe('true');
  if (action !== 'none') await act(async () => (session.querySelector(`#import-session-${action}`) as HTMLButtonElement).click());
  const importButton = [...dialog.querySelectorAll('button')].find(element => element.textContent?.trim() === 'Import')!;
  await act(async () => importButton.click());

  expect(data.brain_dump_inbox).toEqual(first.savedData?.brain_dump_inbox);
  expect(data.groups).toEqual(expect.arrayContaining([{ ...group, modified: expect.any(Number) }]));
  if (action === 'window') {
    expect(chrome.windows.create).toHaveBeenCalledWith({ focused: true, incognito: false });
    expect(chrome.tabs.create).toHaveBeenNthCalledWith(1, {
      url: 'https://example.test/pinned', pinned: true, windowId: 50, index: 0, active: true,
    });
    expect(chrome.tabs.create).toHaveBeenNthCalledWith(2, {
      url: 'https://example.test/second', pinned: false, windowId: 50, index: 1, active: false,
    });
    expect(chrome.tabs.create).toHaveBeenNthCalledWith(3, {
      url: 'https://example.test/third', pinned: false, windowId: 50, index: 2, active: false,
    });
    expect(chrome.tabs.group).toHaveBeenCalledWith({ tabIds: [53, 54], createProperties: { windowId: 50 } });
    expect(chrome.tabGroups.update).toHaveBeenCalledWith(55, { title: 'Research', color: 'blue', collapsed: true });
    expect(chrome.tabs.remove).toHaveBeenCalledWith([51]);
  } else {
    expect(chrome.windows.create).not.toHaveBeenCalled();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  }
  if (action === 'group') {
    expect(data.groups).toMatchObject([{ id: group.id }, {
      tabs: [{ title: 'Pinned', pinned: true }],
    }, {
      name: 'Research', tabs: [{ title: 'Second', pinned: false }, { title: 'Third', pinned: false }],
    }]);
    const before = JSON.stringify(data.groups);
    await importBlueTabBackup(payload, 'group');
    await BackupService.restore(first.id, 'group');
    expect(JSON.stringify(data.groups)).toBe(before);
  } else {
    expect(data.groups).toHaveLength(1);
  }
});

it('downloads a windows-only older row with an empty saved groups array for older importers', async () => {
  data.sessionBackups = [makeHistoryEntry(false)];
  await act(async () => root.render(<SessionBackupSettings />));
  await act(async () => button('Download').click());
  const content = await readDownloadedFile();
  const file = JSON.parse(content);
  // Legacy detection requires groups and accepts exportedAt as its marker.
  const legacyGroups = Array.isArray(file.groups) && typeof file.exportedAt === 'number' ? file.groups : null;
  expect(legacyGroups).toEqual([]);
  expect(file.session.windows).toHaveLength(1);
  const preview = analyzeImportFile({ content, fileName: 'backup.json', existingGroups: [], duplicateHandling: 'allow' });
  expect(preview).toMatchObject({ format: 'bluetab-backup', groupCount: 0, session: { windowCount: 1, tabCount: 3 } });
  await importBlueTabBackup(preview.backupData, 'group');
  expect(data.groups).toMatchObject([{ id: group.id }, { tabs: [{}] }, { name: 'Research', tabs: [{}, {}] }]);
});

it('allows an on-demand capture when off, and disables the button until it finishes', async () => {
  data.backupSettings = { enabled: false, frequency: 'monthly' };
  const send = chrome.runtime.sendMessage as jest.Mock;
  let resolve!: (response: { success: boolean }) => void;
  send.mockReturnValueOnce(new Promise<{ success: boolean }>(done => { resolve = done; }));
  await act(async () => root.render(<SessionBackupSettings />));
  act(() => button('Back up now').click());
  expect(button('Backing up…').disabled).toBe(true);
  expect(send).toHaveBeenCalledWith({ action: 'sessionBackup:capture' });
  await act(async () => resolve({ success: true }));
  expect(button('Back up now').disabled).toBe(false);
  expect(ToastManager.getInstance().success).toHaveBeenCalledWith('Session backup saved');
  expect(await BackupService.getSettings()).toEqual(data.backupSettings);
  expect(chrome.alarms.create).not.toHaveBeenCalledWith(ALARM_NAMES.SESSION_BACKUP, expect.anything());
});

it('offers an unchecked settings opt-in and restores saved data without opening windows', async () => {
  data.settings = { theme: 'light' };
  data.groups = [];
  data.sessionBackups = [{
    id: 'with-settings', timestamp: 100, windows: [], totalTabs: 0, totalGroups: 0, sizeBytes: 100,
    savedData: { groups: [group], settings: { theme: 'dark' } },
  }];
  await act(async () => root.render(<SessionBackupSettings />));
  await act(async () => button('Restore').click());
  const checkbox = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')]
    .find(input => input.parentElement?.textContent?.startsWith('Also restore settings'))!;
  expect(checkbox.checked).toBe(false);
  const restore = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(element => element.textContent === 'Restore saved data only')!;
  await act(async () => restore.click());
  expect(data.settings).toEqual({ theme: 'light' });
  expect(data.groups).toEqual([{ ...group, modified: expect.any(Number) }]);
  expect(chrome.windows.create).not.toHaveBeenCalled();
});

it.each([true, false])(
  'imports settings from a file by default only into an empty Bluetab (has groups: %s)', async hasGroups => {
    data.groups = hasGroups ? [group] : [];
    data.focusSettings = { enabled: true, customDomains: ['added-later.test'], blockedPhrases: [] };
    const dialog = await openImport(JSON.stringify({
      formatVersion: 3, groups: [group], focusSettings: { enabled: true, customDomains: [], blockedPhrases: [] },
    }), hasGroups ? [group] : []);
    const choice = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
      .find(input => input.parentElement?.textContent?.startsWith('Also restore settings'))!;
    expect(choice.checked).toBe(!hasGroups);
    const importButton = [...dialog.querySelectorAll('button')].find(element => element.textContent?.trim() === 'Import')!;
    await act(async () => importButton.click());
    expect(data.focusSettings).toMatchObject({ customDomains: hasGroups ? ['added-later.test'] : [] });
  },
);

it.each(['file', 'history'] as const)('offers the same unchecked replacement choice in %s restore', async path => {
  data.groups = [{ ...group, name: 'Renamed' }];
  const savedData = { groups: [group] };
  let dialog: HTMLElement;
  if (path === 'file') {
    dialog = await openImport(JSON.stringify({ ...savedData, formatVersion: 3 }));
  } else {
    data.sessionBackups = [{ ...makeHistoryEntry(), savedData }];
    await act(async () => root.render(<SessionBackupSettings />));
    await act(async () => button('Restore').click());
    dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  }
  expect(dialog.textContent).toContain('Missing items are added. What you have now stays.');
  expect(dialog.textContent).toContain('Return matching items to their backed-up versions');
  expect(dialog.textContent).toContain('Later changes to matching items are replaced');
  const checkbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(checkbox.checked).toBe(false);
  await act(async () => checkbox.click());
  expect(checkbox.checked).toBe(true);
  const action = path === 'file' ? 'Import' : 'Restore saved data only';
  const restore = [...dialog.querySelectorAll('button')].find(element => element.textContent?.trim() === action)!;
  await act(async () => restore.click());
  expect(data.groups).toEqual([{ ...group, modified: expect.any(Number) }]);
});
