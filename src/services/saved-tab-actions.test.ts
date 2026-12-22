import {
    addBrowserTabsToExistingGroup,
    addTabToExistingGroup,
    restoreSavedTabWithBehavior,
    saveTabsToBlueTab,
} from './saved-tab-actions';
import { Storage } from '../utils/storage';
import { GroupMemoryStorageService } from '../utils/group-memory-storage';
import { FlowStorageService } from '../utils/flow-storage';
import { FlowService } from './flow-service';
import { autoRenameSavedGroupIfUntitled } from './smart-group-naming';
import { randomUUID } from 'node:crypto';
import type { RememberedGroup, TabGroup } from '../types/models';

jest.mock('../utils/storage', () => ({
    Storage: {
        get: jest.fn(),
        atomicUpdate: jest.fn(),
        set: jest.fn(),
        getProjects: jest.fn(),
    },
}));

jest.mock('../utils/group-memory-storage', () => ({
    ...jest.requireActual('../utils/group-memory-storage'),
    GroupMemoryStorageService: {
        getMemory: jest.fn(),
        rememberGroup: jest.fn(),
        partitionTabsByMemory: jest.fn(),
        restoreIntegrationState: jest.fn(),
    },
}));

jest.mock('../utils/flow-storage', () => ({
    FlowStorageService: {
        getFlowSettings: jest.fn(),
    },
}));

const mockRecordGroupActivity = jest.fn();
jest.mock('../utils/group-activity', () => ({
    recordGroupActivity: (...args: unknown[]) => mockRecordGroupActivity(...args),
}));

jest.mock('./flow-service', () => ({
    FlowService: {
        processTabs: jest.fn(),
    },
}));

jest.mock('./smart-group-naming', () => ({
    autoRenameSavedGroupIfUntitled: jest.fn(),
}));

const mockGet = Storage.get as jest.Mock;
const mockSet = Storage.set as jest.Mock;
const mockGetProjects = Storage.getProjects as jest.Mock;
const mockRememberGroup = GroupMemoryStorageService.rememberGroup as jest.Mock;
const mockPartitionTabsByMemory = GroupMemoryStorageService.partitionTabsByMemory as jest.Mock;
const mockRestoreIntegrationState = GroupMemoryStorageService.restoreIntegrationState as jest.Mock;
const mockGetFlowSettings = FlowStorageService.getFlowSettings as jest.Mock;
const mockProcessTabs = FlowService.processTabs as jest.Mock;
const mockAutoRenameSavedGroupIfUntitled = autoRenameSavedGroupIfUntitled as jest.MockedFunction<typeof autoRenameSavedGroupIfUntitled>;
const mockTabsCreate = chrome.tabs.create as jest.Mock;
const mockTabsQuery = chrome.tabs.query as jest.Mock;
const mockTabsRemove = chrome.tabs.remove as jest.Mock;

const NOW = 1_700_000_000_000;

function savedGroup(overrides: Partial<TabGroup> = {}): TabGroup {
    return {
        id: 'group-1',
        name: 'Work',
        tabs: [
            { id: 'tab-1', url: 'https://example.com/a', title: 'A', groupId: 'group-1', timestamp: 1 },
            { id: 'tab-2', url: 'https://example.com/b', title: 'B', groupId: 'group-1', timestamp: 1 },
        ],
        created: 1,
        modified: 1,
        ...overrides,
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(crypto, 'randomUUID', { value: randomUUID, configurable: true });
    (Storage.atomicUpdate as jest.Mock).mockImplementation(async (key, update, fallback) => {
        const current = await mockGet(key) ?? fallback;
        const next = await update(current);
        if (current !== next) await mockSet(key, next);
        return next;
    });
    mockSet.mockResolvedValue(undefined);
    mockGetProjects.mockResolvedValue([]);
    mockRestoreIntegrationState.mockResolvedValue(undefined);
    mockTabsCreate.mockResolvedValue({ id: 99 });
    mockTabsQuery.mockResolvedValue([]);
    mockTabsRemove.mockResolvedValue(undefined);
    mockPartitionTabsByMemory.mockResolvedValue({ buckets: new Map(), remainingTabs: [] });
    mockGetFlowSettings.mockResolvedValue({ enabled: false, rules: [] });
    mockProcessTabs.mockResolvedValue({
        success: true,
        processed: 0,
        matched: 0,
        results: [],
        groupsCreated: [],
        groupsModified: [],
    });
    mockAutoRenameSavedGroupIfUntitled.mockResolvedValue(undefined);


});

describe('restoreSavedTabWithBehavior', () => {
    it('keeps the tab in the list when restoreBehavior is keepInList', async () => {
        const groups = [savedGroup()];
        mockGet.mockResolvedValue({ restoreBehavior: 'keepInList' });

        const result = await restoreSavedTabWithBehavior({
            url: 'https://example.com/a',
            tabId: 'tab-1',
            groupId: 'group-1',
            groups,
            active: false,
        });

        expect(mockTabsCreate).toHaveBeenCalledWith({ url: 'https://example.com/a', active: false });
        expect(mockRememberGroup).not.toHaveBeenCalled();
        expect(mockSet).not.toHaveBeenCalled();
        // Opening a tab from a kept group counts as activity for auto-archive.
        expect(mockRecordGroupActivity).toHaveBeenCalledWith('group-1');
        expect(result.removedFromList).toBe(false);
        expect(result.updatedGroups).toEqual(groups);
    });

    it('remembers the group and removes the restored tab when restoreBehavior is removeFromList', async () => {
        const groups = [savedGroup()];
        mockGet.mockResolvedValue({
            restoreBehavior: 'removeFromList',
            groupMemoryEnabled: true,
            groupMemoryAutoRemember: true,
        });

        const result = await restoreSavedTabWithBehavior({
            url: 'https://example.com/a',
            tabId: 'tab-1',
            groupId: 'group-1',
            groups,
            active: false,
        });

        expect(mockRememberGroup).toHaveBeenCalledWith(groups[0]);
        expect(mockSet).toHaveBeenCalledTimes(1);
        const [, updatedGroups] = mockSet.mock.calls[0];
        expect(updatedGroups).toHaveLength(1);
        expect(updatedGroups[0].tabs.map((tab: { id: string }) => tab.id)).toEqual(['tab-2']);
        expect(result.removedFromList).toBe(true);
        expect(result.updatedGroups[0].tabs.map((tab) => tab.id)).toEqual(['tab-2']);
    });
});

describe('saveTabsToBlueTab', () => {
    it('reuses the remembered tab identity when a removed tab rejoins the same group', async () => {
        let storedGroups = [savedGroup()];
        let rememberedGroup: RememberedGroup | undefined;

        mockGet.mockImplementation(async (key: string) => {
            if (key === 'groups') return storedGroups;
            if (key === 'settings') {
                return {
                    restoreBehavior: 'removeFromList',
                    groupMemoryEnabled: true,
                    groupMemoryAutoRemember: true,
                };
            }
            return null;
        });
        mockSet.mockImplementation(async (key: string, value: TabGroup[]) => {
            if (key === 'groups') storedGroups = value;
        });
        mockRememberGroup.mockImplementation(async (group: TabGroup) => {
            rememberedGroup = {
                id: group.id,
                name: group.name,
                tabs: group.tabs.map((tab) => ({
                    url: tab.url,
                    title: tab.title,
                    favicon: tab.favicon,
                    originalId: tab.id,
                })),
                created: group.created,
                rememberedAt: NOW,
            };
        });
        mockPartitionTabsByMemory.mockImplementation(async (tabs) => ({
            buckets: new Map([[
                'group-1',
                { group: rememberedGroup as RememberedGroup, tabs },
            ]]),
            remainingTabs: [],
        }));

        await restoreSavedTabWithBehavior({
            url: 'https://example.com/a',
            tabId: 'tab-1',
            groupId: 'group-1',
            groups: storedGroups,
            active: false,
        });
        await saveTabsToBlueTab(
            [{ id: 11, title: 'A', url: 'https://example.com/a', pinned: false }],
            'Saved Tabs',
            { closeSourceTabs: false, now: NOW },
        );

        const restoredTab = storedGroups[0].tabs.find((tab) => tab.url === 'https://example.com/a');
        expect(restoredTab?.id).toBe('tab-1');
        expect(storedGroups[0].tabs.map((tab) => tab.id)).toEqual(['tab-2', 'tab-1']);
    });

    it('routes remembered tabs back into group memory without closing source tabs', async () => {
        const rememberedGroup: RememberedGroup = {
            id: 'remembered-1',
            name: 'Remembered',
            tabs: [],
            created: 123,
            rememberedAt: 456,
        };
        mockGet.mockImplementation(async (key: string) => {
            if (key === 'groups') return [];
            if (key === 'settings') return { groupMemoryEnabled: true };
            return null;
        });
        mockPartitionTabsByMemory.mockImplementation(async (tabs) => ({
            buckets: new Map([[rememberedGroup.id, { group: rememberedGroup, tabs }]]),
            remainingTabs: [],
        }));

        const result = await saveTabsToBlueTab(
            [{ id: 11, title: 'Remember me', url: 'https://example.com/remember', pinned: false }],
            'Saved Tabs',
            { closeSourceTabs: false, now: NOW },
        );

        expect(mockSet).toHaveBeenCalledTimes(1);
        const [, savedGroups] = mockSet.mock.calls[0];
        expect(savedGroups).toHaveLength(1);
        expect(savedGroups[0].id).toBe('remembered-1');
        expect(savedGroups[0].tabs[0].groupId).toBe('remembered-1');
        expect(mockTabsRemove).not.toHaveBeenCalled();
        expect(mockProcessTabs).not.toHaveBeenCalled();
        expect(result.memoryRestoredCount).toBe(1);
        expect(result.defaultGroupedCount).toBe(0);
        expect(result.closedCount).toBe(0);
    });

    it('creates a new group and closes source tabs when nothing hits memory or flow', async () => {
        mockGet.mockImplementation(async (key: string) => {
            if (key === 'groups') return [];
            if (key === 'settings') return {};
            return null;
        });
        mockPartitionTabsByMemory.mockImplementation(async (tabs) => ({ buckets: new Map(), remainingTabs: tabs }));
        mockGetFlowSettings.mockResolvedValue({ enabled: false, rules: [] });

        mockTabsQuery.mockResolvedValueOnce([{ id: 21, url: 'https://example.com/fresh' }]);
        const result = await saveTabsToBlueTab(
            [{ id: 21, title: 'Fresh', url: 'https://example.com/fresh', pinned: false }],
            'Fresh Save',
            { closeSourceTabs: true, now: NOW },
        );

        expect(mockSet).toHaveBeenCalledTimes(1);
        const [, savedGroups] = mockSet.mock.calls[0];
        expect(savedGroups).toHaveLength(1);
        expect(savedGroups[0].name).toBe('Fresh Save');
        expect(savedGroups[0].tabs).toHaveLength(1);
        expect(savedGroups[0].tabs[0].groupId).toBe(savedGroups[0].id);
        expect(mockTabsRemove).toHaveBeenCalledWith([21]);
        expect(result.memoryRestoredCount).toBe(0);
        expect(result.defaultGroupedCount).toBe(1);
        expect(result.closedCount).toBe(1);
    });

    it('preserve_set mode keeps cross-domain tabs together in one explicit group', async () => {
        mockGet.mockImplementation(async (key: string) => {
            if (key === 'groups') return [];
            if (key === 'settings') return {};
            return null;
        });

        mockTabsQuery.mockResolvedValueOnce([
            { id: 51, url: 'https://www.patika.dev/blog/gpt-4o' },
            { id: 52, url: 'https://webrazzi.com/2025/04/07/ai-models' },
        ]);
        const result = await saveTabsToBlueTab(
            [
                { id: 51, title: 'Patika', url: 'https://www.patika.dev/blog/gpt-4o', pinned: false },
                { id: 52, title: 'Webrazzi', url: 'https://webrazzi.com/2025/04/07/ai-models', pinned: false },
            ],
            'AI Modelleri 2025',
            { closeSourceTabs: true, now: NOW, mode: 'preserve_set' as const },
        );

        expect(mockPartitionTabsByMemory).not.toHaveBeenCalled();
        expect(mockProcessTabs).not.toHaveBeenCalled();
        expect(mockSet).toHaveBeenCalledTimes(1);
        const [, savedGroups] = mockSet.mock.calls[0];
        expect(savedGroups).toHaveLength(1);
        expect(savedGroups[0].name).toBe('AI Modelleri 2025');
        expect(savedGroups[0].tabs.map((tab: { title: string }) => tab.title)).toEqual([
            'Patika',
            'Webrazzi',
        ]);
        expect(mockTabsRemove).toHaveBeenCalledWith([51, 52]);
        expect(result.defaultGroupedCount).toBe(2);
        expect(result.memoryRestoredCount).toBe(0);
        expect(result.flowMatchedCount).toBe(0);
    });

    it('passes projectId into the default-created group and triggers auto-rename for untitled saves', async () => {
        mockGet.mockImplementation(async (key: string) => {
            if (key === 'groups') return [];
            if (key === 'settings') return {};
            return null;
        });
        mockPartitionTabsByMemory.mockImplementation(async (tabs) => ({ buckets: new Map(), remainingTabs: tabs }));
        mockGetFlowSettings.mockResolvedValue({ enabled: false, rules: [] });

        const result = await saveTabsToBlueTab(
            [{ id: 31, title: 'Fresh', url: 'https://example.com/fresh', pinned: false }],
            'Session 10:30:00 PM',
            { closeSourceTabs: false, now: NOW, projectId: 'project-1', isPro: true },
        );

        expect(mockSet).toHaveBeenCalledWith(
            'groups',
            expect.arrayContaining([
                expect.objectContaining({ projectId: 'project-1', name: 'Session 10:30:00 PM' }),
            ]),
        );
        expect(mockAutoRenameSavedGroupIfUntitled).toHaveBeenCalledWith(
            expect.objectContaining({
                initialName: 'Session 10:30:00 PM',
                isPro: true,
            }),
        );
        expect(result.defaultGroupedCount).toBe(1);
    });

    it('does not trigger auto-rename when all tabs are handled by memory restore', async () => {
        const rememberedGroup: RememberedGroup = {
            id: 'remembered-2',
            name: 'Remembered Two',
            tabs: [],
            created: 123,
            rememberedAt: 456,
        };
        mockGet.mockImplementation(async (key: string) => {
            if (key === 'groups') return [];
            if (key === 'settings') return { groupMemoryEnabled: true };
            return null;
        });
        mockPartitionTabsByMemory.mockImplementation(async (tabs) => ({
            buckets: new Map([[rememberedGroup.id, { group: rememberedGroup, tabs }]]),
            remainingTabs: [],
        }));

        await saveTabsToBlueTab(
            [{ id: 41, title: 'Remember me', url: 'https://example.com/remember', pinned: false }],
            'Session 11:00:00 PM',
            { closeSourceTabs: false, now: NOW, isPro: true },
        );

        expect(mockAutoRenameSavedGroupIfUntitled).not.toHaveBeenCalled();
    });
});

describe('saving browser groups', () => {
    let groups: TabGroup[];
    let settings: Record<string, unknown>;
    let metadata: Record<number, unknown>;
    const native = (id: number, title?: string): chrome.tabGroups.TabGroup => ({
        id, title, color: 'blue', windowId: 1, collapsed: false,
    });
    const browserTab = (id: number, groupId: number, index: number, pinned = false) => ({
        id, groupId, index, windowId: 1, pinned, title: 'Tab ' + id, url: 'https://example.test/' + id,
    });

    beforeEach(() => {
        groups = [];
        settings = {};
        metadata = {};
        mockGet.mockImplementation(async key => ({
            groups, settings, vtl_tab_metadata: metadata,
        })[key as 'groups' | 'settings' | 'vtl_tab_metadata'] ?? null);
        mockSet.mockImplementation(async (key, value) => { if (key === 'groups') groups = value; });
        mockPartitionTabsByMemory.mockImplementation(async tabs => ({ buckets: new Map(), remainingTabs: tabs }));
        jest.mocked(chrome.tabGroups.get).mockReset();
        jest.mocked(chrome.tabGroups.query).mockReset();
    });

    it('keeps strip order and project, and passes only ungrouped tabs to Flow', async () => {
        jest.mocked(chrome.tabGroups.get).mockImplementation(async id =>
            id === 2 ? native(id, 'Session 123') : native(id));
        mockGetFlowSettings.mockResolvedValue({ enabled: true, rules: [{}] });
        settings = { pinnedTabsMode: 'exclude' };
        mockTabsQuery.mockResolvedValueOnce([1, 2, 3, 4, 5].map(id => browserTab(id, -1, id)));
        const result = await saveTabsToBlueTab([
            browserTab(4, 2, 3), browserTab(1, 2, 0), browserTab(2, -1, 1),
            browserTab(3, 3, 2), browserTab(5, -1, 4, true),
        ], 'Window', { closeSourceTabs: true, now: NOW, projectId: 'project', isPro: true });

        expect(groups.map(group => [group.name, group.projectId, group.tabs.map(tab => tab.title)])).toEqual([
            ['Session 123', 'project', ['Tab 1', 'Tab 4']],
            ['Window', 'project', ['Tab 2']],
            ['Unnamed Group', 'project', ['Tab 3']],
        ]);
        expect(mockProcessTabs).toHaveBeenCalledWith([expect.objectContaining({ title: 'Tab 2' })], expect.any(Array));
        expect(mockAutoRenameSavedGroupIfUntitled).not.toHaveBeenCalledWith(expect.objectContaining({ initialName: 'Session 123' }));
        expect(mockAutoRenameSavedGroupIfUntitled).toHaveBeenCalledWith(expect.objectContaining({ initialName: 'Unnamed Group', untitled: true }));
        expect(mockSet).toHaveBeenCalledTimes(1);
        expect(mockTabsRemove).toHaveBeenCalledTimes(1);
        expect(mockSet.mock.invocationCallOrder[0]).toBeLessThan(mockTabsRemove.mock.invocationCallOrder[0]);
        expect(mockTabsRemove).toHaveBeenCalledWith([1, 2, 3, 4]);
        expect(result).toMatchObject({ processedCount: 4, defaultGroupedCount: 4, closedCount: 4 });
    });

    it('returns tabs to the remembered group of the same name with its IDs, notes, tags and project', async () => {
        const old = {
            id: 'remembered', name: 'Old name', notes: 'notes', tags: ['tag'], projectId: 'project',
            created: NOW - 1, rememberedAt: NOW,
            tabs: [{ url: 'https://example.test/1', title: 'Original', originalId: 'original' }],
        };
        mockGetProjects.mockResolvedValue([{ id: 'project' }]);
        mockPartitionTabsByMemory.mockImplementation(async tabs => ({
            buckets: new Map([[old.id, { group: old, tabs: tabs.slice(0, 1) }]]), remainingTabs: tabs.slice(1),
        }));
        jest.mocked(chrome.tabGroups.get).mockResolvedValue(native(2, 'Old name'));
        const result = await saveTabsToBlueTab([browserTab(1, 2, 0), browserTab(2, 2, 1)], 'Window');
        expect(groups).toMatchObject([{
            id: old.id, name: 'Old name', notes: 'notes', projectId: 'project', tags: ['tag'],
            tabs: [{ id: 'original', groupId: old.id }, { groupId: old.id }],
        }]);
        expect(result.memoryRestoredCount).toBe(2);
        expect(mockProcessTabs).not.toHaveBeenCalled();
    });

    it('never renames or fills another saved group because one tab in the browser group came from it', async () => {
        const old = savedGroup({ id: 'old', name: 'Old name' });
        groups = [old];
        const remembered: RememberedGroup = { id: 'old', name: 'Old name', created: NOW - 1, rememberedAt: NOW, tabs: [] };
        mockPartitionTabsByMemory.mockImplementation(async tabs => ({
            buckets: new Map([[remembered.id, { group: remembered, tabs: tabs.slice(0, 1) }]]), remainingTabs: tabs.slice(1),
        }));
        jest.mocked(chrome.tabGroups.get).mockResolvedValue(native(2, 'Work'));
        await saveTabsToBlueTab([browserTab(1, 2, 0), browserTab(2, 2, 1)], 'Window');
        expect(groups).toHaveLength(2);
        expect(groups[0]).toEqual(old);
        expect(groups[1]).toMatchObject({ name: 'Work', tabs: [{ title: 'Tab 1' }, { title: 'Tab 2' }] });
    });

    it('keeps a name changed in Bluetab after the browser group was restored', async () => {
        groups = [savedGroup({ id: 'original', name: 'Renamed in Bluetab' })];
        const original: RememberedGroup = { id: 'original', name: 'Trip', created: NOW - 1, rememberedAt: NOW, tabs: [] };
        jest.mocked(GroupMemoryStorageService.getMemory).mockResolvedValue({ groups: { original }, urlIndex: {} });
        (chrome.storage.session.get as jest.Mock).mockResolvedValueOnce({ 'restored_native_group:2': { id: 'original', title: 'Trip' } });
        jest.mocked(chrome.tabGroups.get).mockResolvedValue(native(2, 'Trip'));
        await saveTabsToBlueTab([browserTab(1, 2, 0)], 'Window');
        expect(groups).toHaveLength(1);
        expect(groups[0].name).toBe('Renamed in Bluetab');
        expect(groups[0].tabs).toHaveLength(3);
    });

    it('reserves an exact remembered ID across native and ungrouped partitions', async () => {
        const app = 'https://app.example/';
        const original: RememberedGroup = {
            id: 'original', name: 'Trip', created: NOW, rememberedAt: NOW,
            tabs: [{ url: app + '#/a', originalId: 'a', title: 'App' }],
        };
        jest.mocked(GroupMemoryStorageService.getMemory).mockResolvedValue({ groups: { original }, urlIndex: {} });
        (chrome.storage.session.get as jest.Mock).mockResolvedValueOnce({
            'restored_native_group:2': { id: 'original', title: 'Trip' },
        });
        jest.mocked(chrome.tabGroups.get).mockResolvedValue(native(2, 'Trip'));
        mockPartitionTabsByMemory.mockImplementation(async tabs => ({
            buckets: new Map([[original.id, { group: original, tabs }]]), remainingTabs: [],
        }));
        await saveTabsToBlueTab([
            { ...browserTab(1, 2, 0), url: app + '#/changed' },
            { ...browserTab(2, -1, 1), url: app + '#/a' },
        ], 'Window');
        expect(groups[0].tabs.map(tab => tab.url)).toEqual([app + '#/changed', app + '#/a']);
        expect(groups[0].tabs.filter(tab => tab.id === 'a').map(tab => tab.url)).toEqual([app + '#/a']);
    });

    it('saves the tabs to the default group when the Flow rules fail', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => {});
        mockGetFlowSettings.mockResolvedValue({ enabled: true, rules: [{}] });
        mockProcessTabs.mockResolvedValueOnce({
            success: false, processed: 0, matched: 0, results: [], groupsCreated: [], groupsModified: [], error: 'Broken rule',
        });
        mockTabsQuery.mockResolvedValueOnce([browserTab(1, -1, 0)]);
        const result = await saveTabsToBlueTab([browserTab(1, -1, 0)], 'Window', { closeSourceTabs: true });
        expect(groups).toMatchObject([{ name: 'Window', tabs: [{ title: 'Tab 1' }] }]);
        expect(result).toMatchObject({ defaultGroupedCount: 1, closedCount: 1 });
        error.mockRestore();
    });

    it('uses the restored browser group link if its tabs now match a different remembered group', async () => {
        const original: RememberedGroup = {
            id: 'original', name: 'Original name', notes: 'Original notes',
            created: NOW - 1, rememberedAt: NOW, tabs: [],
        };
        const other = { ...original, id: 'other', name: 'Other' };
        jest.mocked(GroupMemoryStorageService.getMemory).mockResolvedValue({ groups: { original, other }, urlIndex: {} });
        (chrome.storage.session.get as jest.Mock).mockResolvedValueOnce({ 'restored_native_group:2': { id: 'original', title: 'Original name' } });
        mockPartitionTabsByMemory.mockImplementation(async tabs => ({
            buckets: new Map([[other.id, { group: other, tabs }]]), remainingTabs: [],
        }));
        jest.mocked(chrome.tabGroups.get).mockResolvedValue(native(2, 'Changed title'));
        await saveTabsToBlueTab([browserTab(1, 2, 0)], 'Window');
        expect(groups).toMatchObject([{ id: original.id, name: 'Changed title', notes: original.notes }]);
    });

    it('rejoins hidden tabs with their known parent and keeps unknown or failed groups ungrouped', async () => {
        const work = native(2, 'Work');
        metadata = { 1: { originalGroup: { id: 2, title: 'Old work title', color: 'blue' } } };
        jest.mocked(chrome.tabGroups.get).mockImplementation(async id => {
            if (id === 2) return work;
            if (id === 4) return native(4, 'H:Old work title');
            if (id === 5) return native(5, 'Hidden');
            throw new Error('Lookup failed');
        });
        jest.mocked(chrome.tabGroups.query).mockResolvedValue([work]);
        await saveTabsToBlueTab([
            browserTab(1, 4, 0), browserTab(2, 2, 1), browserTab(3, 5, 2), browserTab(4, 6, 3),
        ], 'Window');
        expect(groups.map(group => [group.name, group.tabs.map(tab => tab.title)]))
            .toEqual([['Work', ['Tab 1', 'Tab 2']], ['Window', ['Tab 3', 'Tab 4']]]);
    });

    it('does not close any source tabs when a group write fails', async () => {
        jest.mocked(chrome.tabGroups.get).mockImplementation(async id => native(id, 'Group ' + id));
        mockSet.mockRejectedValueOnce(new Error('Write failed'));
        await expect(saveTabsToBlueTab([browserTab(1, 1, 0), browserTab(2, 2, 1)], 'Window', {
            closeSourceTabs: true, mode: 'preserve_set',
        })).rejects.toThrow('Write failed');
        expect(mockTabsRemove).not.toHaveBeenCalled();
    });

    it('uses the existing ungrouped path when the browser omits the group API', async () => {
        const api = chrome.tabGroups;
        Reflect.deleteProperty(chrome, 'tabGroups');
        try {
            await saveTabsToBlueTab([browserTab(1, 2, 0), browserTab(2, 3, 1)], 'Window');
            expect(groups.map(group => group.name)).toEqual(['Window']);
            expect(groups[0].tabs).toHaveLength(2);
        } finally {
            Object.assign(chrome, { tabGroups: api });
        }
    });

    it('keeps the single-tab behavior when expressly saving this tab', async () => {
        jest.mocked(chrome.tabGroups.get).mockResolvedValue(native(2, 'Work'));
        await saveTabsToBlueTab([browserTab(1, 2, 0)], 'Tab 1', { preserveBrowserGroups: false });
        expect(chrome.tabGroups.get).not.toHaveBeenCalled();
        expect(groups.map(group => group.name)).toEqual(['Tab 1']);
    });
});

it('keeps a blocked single file in the saved group even in remove-from-list mode', async () => {
    const group = savedGroup();
    const file = { ...group.tabs[0], url: 'file:///tmp/test.html' };
    group.tabs[0] = file;
    mockGet.mockResolvedValue({ restoreBehavior: 'removeFromList' });
    mockTabsCreate.mockRejectedValueOnce(new Error('Localized browser error'));
    const result = await restoreSavedTabWithBehavior({
        url: file.url, tabId: file.id, groupId: group.id, groups: [group],
    });
    expect(result).toMatchObject({
        updatedGroups: [group], removedFromList: false, failure: { url: file.url, reason: 'fileAccess' },
    });
    expect(mockRememberGroup).not.toHaveBeenCalled();
    expect(mockSet).not.toHaveBeenCalled();
});

it('saves and closes six tabs with their exact addresses, including equal titles and repeated query names', async () => {
    mockGet.mockImplementation(async key => key === 'settings' ? { groupMemoryEnabled: false, duplicateHandling: 'reject' } : null);
    const urls = [
        'https://mail.example/#inbox/AAA',
        'https://docs.example/guide.pdf#page=12',
        'https://app.example/#/project/1',
        'https://app.example/#/project/2',
        'https://app.example/?z=a%20b&x=2&x=1#/project/2',
        'https://app.example/?x=1&x=2&z=a+b#/project/2',
    ];
    mockTabsQuery.mockResolvedValueOnce(urls.map((url, index) => ({ id: index + 1, url })));
    const result = await saveTabsToBlueTab(urls.map((url, index) => ({
        id: index + 1, url, title: 'App', pinned: false,
    })), 'Session', { closeSourceTabs: true, renameDefaultGroups: false });
    expect(result.savedGroups.flatMap(group => group.tabs.map(tab => tab.url))).toEqual(urls);
    expect(result).toMatchObject({ processedCount: 6, closedCount: 6 });
    expect(mockTabsRemove).toHaveBeenCalledWith([1, 2, 3, 4, 5, 6]);
});

it('saves a new route beside a legacy page and closes the tabs whose page is saved', async () => {
    const old = savedGroup({ tabs: [{
        id: 'legacy', url: 'https://app.example/?a=1&b=2', title: 'App', groupId: 'group-1', timestamp: 1,
    }] });
    let groups = [old];
    mockSet.mockImplementation(async (key, value) => { if (key === 'groups') groups = value; });
    mockGet.mockImplementation(async key => key === 'settings'
        ? { groupMemoryEnabled: false, duplicateHandling: 'reject' }
        : key === 'groups' ? groups : null);
    const url = 'https://app.example/?b=2&a=1#/new';
    const tabs = [
        { id: 1, url, title: 'App', pinned: false },
        { id: 2, url: old.tabs[0].url, title: 'App', pinned: false },
        { id: 3, url: 'https://app.example/?b=2&a=1', title: 'App', pinned: false },
    ];
    mockTabsQuery.mockResolvedValueOnce(tabs);
    const result = await saveTabsToBlueTab(tabs, 'Session', { closeSourceTabs: true, renameDefaultGroups: false });
    expect(result.savedGroups[1].tabs).toEqual([expect.objectContaining({ url })]);
    expect(mockTabsRemove).toHaveBeenCalledWith([1, 2, 3]);
});

it('adds distinct full tab and link addresses to an existing group and rejects a repeat', async () => {
    let groups = [savedGroup({ tabs: [] })];
    mockGet.mockImplementation(async key => key === 'groups' ? groups : { duplicateHandling: 'reject' });
    mockSet.mockImplementation(async (key, value) => { if (key === 'groups') groups = value; });
    (GroupMemoryStorageService.getMemory as jest.Mock).mockResolvedValue({ groups: {}, urlIndex: {} });
    const a = { url: 'https://app.example/?b=a%20b&a=1#/a', title: 'App', pinned: false };
    const b = { ...a, url: 'https://app.example/?b=a%20b&a=1#/b' };
    const link = { ...b, title: b.url };
    expect(await addTabToExistingGroup(a, 'group-1')).toMatchObject({ addedTab: { url: a.url } });
    expect(await addTabToExistingGroup(link, 'group-1')).toMatchObject({ addedTab: { url: b.url } });
    expect(await addTabToExistingGroup({ ...b, url: 'https://app.example/?a=1&b=a+b#/b' }, 'group-1')).toBeNull();
    expect(groups[0].tabs.map(tab => tab.url)).toEqual([a.url, b.url]);
});

it('leaves a tab open if it navigates to a different route while saving', async () => {
    mockGet.mockImplementation(async key => key === 'settings' ? { groupMemoryEnabled: false } : null);
    const tab = { id: 1, url: 'https://app.example/#/before', title: 'App', pinned: false };
    mockTabsQuery.mockResolvedValueOnce([{ ...tab, pendingUrl: 'https://app.example/#/after' }]);
    const result = await saveTabsToBlueTab([tab], 'Session', { closeSourceTabs: true, renameDefaultGroups: false });
    expect(result.savedGroups[0].tabs[0].url).toBe(tab.url);
    expect(result.closedCount).toBe(0);
    expect(mockTabsRemove).not.toHaveBeenCalled();
});

it('bulk adds full routes to an existing group and marks every saved page for closing', async () => {
    const url = 'https://app.example/?a=1&b=2';
    const target = savedGroup({ tabs: [{ id: 'old', url, title: 'App', timestamp: 1, groupId: 'group-1' }] });
    const inputs = [url + '#/a', url + '#/b', 'https://app.example/?b=2&a=1', url].map((address, index) => ({
        id: index + 1, url: address, title: 'App', pinned: false,
    }));
    mockGet.mockImplementation(async key => key === 'groups' ? [target] : { duplicateHandling: 'reject' });
    const result = await addBrowserTabsToExistingGroup(inputs, target.id);
    expect(result).toMatchObject({ addedCount: 2, savedSources: inputs });
    expect(mockSet).toHaveBeenCalledWith('groups', [expect.objectContaining({
        tabs: [target.tabs[0], expect.objectContaining({ url: inputs[0].url }), expect.objectContaining({ url: inputs[1].url })],
    })]);
});
