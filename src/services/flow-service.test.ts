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
        groups: { source: { ...original[0], rememberedAt: 1 }, target: { ...original[1], rememberedAt: 1 } },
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
