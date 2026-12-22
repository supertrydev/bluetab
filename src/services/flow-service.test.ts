import { GroupMemoryStorageService, rememberedPageKeys } from '@/utils/group-memory-storage';
import { saveTabsToBlueTab } from './saved-tab-actions';
import { randomUUID } from 'node:crypto';
import { FlowRuleSchema, getDefaultFlowSettings, type FlowRule, type FlowSettings } from '@/types/flow';
import type { TabGroup } from '@/types/models';
import { FlowStorageService as store } from '@/utils/flow-storage';
import { Storage } from '@/utils/storage';
import { FlowService } from './flow-service';
import { previewSaved, applySaved } from './flow-saved';
import { detectRuleConflicts, openPages, tryTab } from '@/flow/rules';

jest.mock('@/utils/auth-state', () => ({ getAuthState: async () => ({ isPro: true }) }));

const rule: FlowRule = {
    id: 'one', name: 'Reviews', enabled: true, created: 1, modified: 2, priority: 0,
    conditions: [{ id: 'host', type: 'domain_contains', value: 'example.org' }],
    action: { type: 'add_to_or_create', newGroupName: 'Reviews', projectId: 'work' },
};
const tab = (id: string, groupId = 'source') => ({ id, url: 'https://example.org/' + id, title: id, timestamp: 1, groupId });
const group = (id: string, name: string, tabs: TabGroup['tabs'] = [tab(id, id)]): TabGroup => ({ id, name, tabs, created: 1, modified: 1 });

let data: { groups: TabGroup[]; flowSettings: FlowSettings; [key: string]: unknown };

beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(crypto, 'randomUUID', { value: randomUUID, configurable: true });
    data = { flowSettings: { ...getDefaultFlowSettings(), rules: [rule] }, projects: [{ id: 'work' }],
        groups: [group('source', 'Inbox'), group('target', 'Reviews')] };
    (chrome.storage.local.get as jest.Mock).mockImplementation((keys: string | string[], callback?) => {
        const values = Object.fromEntries([keys].flat().map(key => [key, data[key]]));
        const copy = JSON.parse(JSON.stringify(values));
        return callback ? callback(copy) : Promise.resolve(copy);
    });
    (chrome.storage.local.set as jest.Mock).mockImplementation((patch, callback) => {
        Object.assign(data, JSON.parse(JSON.stringify(patch)));
        callback();
    });
});

it('keeps simultaneous triggers and a concurrent rule edit', async () => {
    await Promise.all([
        store.incrementRuleTrigger('one'), store.incrementRuleTrigger('one'),
        store.updateRule('one', { name: 'Changed' }), store.updateStats(5, ['one', 'one']),
        store.showRuleTest(false), store.toggleFlow(false),
    ]);
    expect(data.flowSettings).toMatchObject({ enabled: false, showRuleTest: false, executionCount: 5,
        rules: [{ name: 'Changed', triggerCount: 4 }] });
});

it('stages a batch inside the groups lock and writes all its counters just once', async () => {
    expect(FlowRuleSchema.parse(rule).action.projectId).toBe('work');
    await Storage.atomicUpdate<TabGroup[]>('groups', async () => {
        const groups: TabGroup[] = [];
        const result = await FlowService.processTabs([tab('a'), tab('b'), { ...tab('c'), url: 'https://example.net' }], groups);
        expect(result.matched).toBe(2);
        expect(groups).toMatchObject([{ projectId: 'work', tabs: [{ id: 'a' }, { id: 'b' }] }]);
        expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
        return groups;
    });
    expect(data.flowSettings).toMatchObject({ executionCount: 3, rules: [{ triggerCount: 2 }] });
});

it('does not assign a deleted project or change an existing group project', async () => {
    data.projects = [];
    const groups: TabGroup[] = [];
    await FlowService.processTabs([tab('a')], groups);
    expect(groups[0].projectId).toBeUndefined();
    groups[0].projectId = 'other';
    await FlowService.processTabs([tab('b')], groups);
    expect(groups[0].projectId).toBe('other');
});

it('uses the same domain boundaries, case, exclusion, order and enabled state in the tester', () => {
    const exact: FlowRule = { ...rule, id: 'two', conditions: [...rule.conditions,
        { id: 'title', type: 'title_contains', value: 'PR', caseSensitive: true }] };
    expect(tryTab([rule], 'fakeexample.org', '')).toEqual([]);
    expect(tryTab([rule, exact], 'docs.example.org', 'PR')).toEqual([rule, exact]);
    expect(tryTab([exact, rule], 'example.org', 'pr')).toEqual([rule]);
    expect(tryTab([{ ...rule, enabled: false }, exact], 'example.org', 'PR')).toEqual([exact]);
    expect(detectRuleConflicts([rule, exact]).get('two')).toBe(1);
    expect(detectRuleConflicts([rule, { ...exact, conditionOperator: 'OR' }]).size).toBe(0);
    expect(detectRuleConflicts([{ ...rule, conditions: [{ ...rule.conditions[0], negate: true }] }, exact]).size).toBe(0);
    expect(detectRuleConflicts([exact, rule]).size).toBe(0);
});

it('lists only ordinary non-private pages, most recent first', () => {
    const pages = openPages([{ url: 'https://a.test', lastAccessed: 1 }, { url: 'chrome://settings' },
        { url: 'file:///private' }, { url: 'https://private.test', incognito: true },
        { url: 'http://b.test', lastAccessed: 2 }] as chrome.tabs.Tab[]);
    expect(pages.map(page => page.url)).toEqual(['http://b.test', 'https://a.test']);
});

it('previews without writes, applies groups and memory together, and undoes once without reverting unrelated changes', async () => {
    const original = data.groups;
    const memory = {
        groups: { source: { ...original[0], rememberedAt: 1, tabs: original[0].tabs.map(item => ({ ...item, originalId: item.id })) },
            target: { ...original[1], rememberedAt: 1, tabs: original[1].tabs.map(item => ({ ...item, originalId: item.id })) } },
        urlIndex: { [tab('source').url]: 'source', [tab('target').url]: 'target' },
    };
    data.groupMemory = memory;
    const plan = await previewSaved();
    expect(plan.removed).toBe(1);
    expect(plan.moves.map(move => move.tab.id)).toEqual(['source']);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    const receipt = await applySaved(plan);
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
    expect(data.groups).toMatchObject([{ id: 'target', tabs: [{ id: 'target' }, { id: 'source', groupId: 'target' }] }]);
    expect(data.groupMemory).toMatchObject({ urlIndex: { [tab('source').url]: 'target' } });
    const added = group('later', 'Later');
    data.groups.push(added);
    expect(await receipt?.undo()).toBe(true);
    expect(data.groups).toEqual([...original, added]);
    expect(data.groupMemory).toEqual(memory);
    expect(await receipt?.undo()).toBe(false);
});

it('protects both ends, including separate pin settings and local mirrors', async () => {
    data.groups.push({ ...group('lock', 'Locked'), locked: true }, { ...group('pin', 'Pin'), isPinned: true },
        group('shared', 'Shared'), group('discord', 'Chat'), group('savedPin', 'Pin'), group('linear', 'Linear'),
        group('notion', 'Notes'), group('pinnedTab', 'Pinned tab', [{ ...tab('p'), pinned: true }]));
    data.bluet_shared_refs = [{ id: 'shared', type: 'tabgroup' }];
    data.pinSettings = { pinnedGroups: { savedPin: { isPinned: true } } };
    data['discord_mirror:discord'] = { channel: 'abc' };
    data.linear_sync_data = { groups: { linear: {} } };
    data.integration_settings = { auto_sync_groups: [{ groupId: 'notion' }] };
    const plan = await previewSaved();
    expect(plan.moves.map(move => move.tab.id)).toEqual(['source']);
    data['slack_mirror:target'] = { channel: 'work' };
    expect(await applySaved(plan)).toBeUndefined();
    expect((await previewSaved()).moves).toHaveLength(0);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
});

it('refuses stale plans and conflicting undo', async () => {
    const plan = await previewSaved();
    data.groups[0].notes = 'new';
    expect(await applySaved(plan)).toBeUndefined();
    const receipt = await applySaved(await previewSaved());
    data.groups[0].notes = 'changed';
    await expect(receipt!.undo()).rejects.toThrow();
    expect(data.groups[0].notes).toBe('changed');
});

it('does not move a tab again on a second create-only run', async () => {
    data.groups = [group('source', 'Inbox')];
    data.flowSettings.rules = [{ ...rule, action: { ...rule.action, type: 'create_group' } }];
    const receipt = await applySaved(await previewSaved());
    expect(data.groups[0].projectId).toBe('work');
    expect((await previewSaved()).moves).toHaveLength(0);
    await receipt!.undo();
    expect(data.groups[0].id).toBe('source');
});

it('moves full addresses in Group Memory and undoes without dropping another route from the same app', async () => {
    const moving = { ...tab('moving'), url: 'https://example.org/app?z=a%20b&a=1#/one' };
    const open = { ...tab('open'), url: 'https://example.org/app?a=1&z=a+b#/two' };
    data.groups[0].tabs = [moving];
    const memory = {
        groups: {
            source: { ...data.groups[0], rememberedAt: 1, tabs: [
                { originalId: moving.id, url: 'https://example.org/app?a=1&z=a+b', title: moving.title },
                { originalId: open.id, url: open.url, title: open.title },
            ] },
            target: { ...data.groups[1], rememberedAt: 1, tabs: [] },
        },
        urlIndex: { 'https://example.org/app?a=1&z=a+b': 'source', [open.url]: 'source' },
    };
    data.groupMemory = memory;
    const receipt = await applySaved(await previewSaved());
    expect(data.groupMemory).toMatchObject({
        groups: { source: { tabs: [expect.objectContaining({ url: open.url })] },
            target: { tabs: [expect.objectContaining({ url: moving.url, originalId: moving.id })] } },
        urlIndex: { [open.url]: 'source', 'https://example.org/app?a=1&z=a+b#/one': 'target' },
    });
    expect(await receipt?.undo()).toBe(true);
    expect(data.groupMemory).toEqual(memory);
});

it('remembers full addresses, prefers exact matches across groups, and uses each remembered ID once', async () => {
    const app = 'https://app.example/';
    const first = group('first', 'First', ['a', 'b'].map(id => ({ ...tab(id, 'first'), url: app + '#/' + id })));
    const second = group('second', 'Second', [{ ...tab('c', 'second'), url: app + '#/c' }]);
    await GroupMemoryStorageService.rememberGroup(first);
    await GroupMemoryStorageService.rememberGroup(second);
    expect((await GroupMemoryStorageService.getMemory()).groups.first.tabs.map(item => item.url)).toEqual([app + '#/a', app + '#/b']);
    data.groups = [];
    const urls = [app + '#/changed', app + '#/a', app + '#/b', app + '#/c'];
    const { savedGroups } = await saveTabsToBlueTab(urls.map(url => ({ url, title: 'App', pinned: false })), 'Default');
    const byGroup = new Map(savedGroups.map(item => [item.id, item.tabs]));
    expect(byGroup.get('first')).toEqual([
        expect.objectContaining({ id: 'a', url: urls[1] }),
        expect.objectContaining({ id: 'b', url: urls[2] }),
    ]);
    expect(byGroup.get('second')).toEqual([
        expect.objectContaining({ url: urls[0] }),
        expect.objectContaining({ id: 'c', url: urls[3] }),
    ]);
    expect(new Set(savedGroups.flatMap(item => item.tabs.map(entry => entry.id))).size).toBe(4);
});

it('brings tabs back to their group after they were reopened one by one', async () => {
    const urls = ['https://a.example/#one', 'https://b.example/', 'https://c.example/'];
    const trip = group('trip', 'Trip', urls.map((url, index) => ({ ...tab(`t${index}`, 'trip'), url })));
    // Every click remembers what the group still holds at that moment.
    await GroupMemoryStorageService.rememberGroup(trip);
    await GroupMemoryStorageService.rememberGroup({ ...trip, tabs: trip.tabs.slice(1) });
    expect([...rememberedPageKeys(await GroupMemoryStorageService.getMemory())].sort())
        .toEqual(['https://a.example/', 'https://b.example/', 'https://c.example/']);
    data.groups = [];
    // The web app changed the fragment of the first tab in the meantime.
    const { savedGroups } = await saveTabsToBlueTab(
        ['https://a.example/#two', urls[1]].map(url => ({ url, title: 'Page', pinned: false })), 'Default');
    expect(savedGroups.map(item => [item.id, item.tabs.map(entry => entry.url)]))
        .toEqual([['trip', ['https://a.example/#two', 'https://b.example/']]]);
});

it('uses a legacy memory ID only once and gives it to the exact match ahead of changed fragments', async () => {
    const app = 'https://app.example/';
    const old = { ...group('legacy', 'Legacy', []), rememberedAt: 1,
        tabs: [{ originalId: 'old-tab', url: app, title: 'App' }] };
    data.groups = [];
    data.groupMemory = { groups: { legacy: old }, urlIndex: { [app]: 'legacy' } };
    const urls = [app + '#/a', app + '#/b', app];
    const { savedGroups } = await saveTabsToBlueTab(urls.map(url => ({ url, title: 'App', pinned: false })), 'Default');
    expect(savedGroups).toHaveLength(1);
    expect(savedGroups[0].id).toBe('legacy');
    expect(savedGroups[0].tabs.map(item => item.url)).toEqual(urls);
    expect(savedGroups[0].tabs.filter(item => item.id === 'old-tab').map(item => item.url)).toEqual([app]);
    expect(new Set(savedGroups[0].tabs.map(item => item.id)).size).toBe(3);
});

it('recovers an older exact memory match when a newer owner of that address is forgotten', async () => {
    const address = 'https://app.example/#/one';
    const first = group('first', 'First', [{ ...tab('first'), url: address }]);
    const second = group('second', 'Second', [{ ...tab('second'), url: address }]);
    const other = group('other', 'Other', [{ ...tab('other'), url: 'https://app.example/#/other' }]);
    await GroupMemoryStorageService.rememberGroup(first);
    await GroupMemoryStorageService.rememberGroup(second);
    await GroupMemoryStorageService.rememberGroup(other);
    expect((await GroupMemoryStorageService.findGroupByUrl(address))?.id).toBe('second');
    await GroupMemoryStorageService.forgetGroup('second');
    expect((await GroupMemoryStorageService.findGroupByUrl(address))?.id).toBe('first');
});
