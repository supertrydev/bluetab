import type { FlowRule } from '@/types/flow';
import type { Project, TabGroup, TabItem } from '@/types/models';
import { getAuthState } from '@/utils/auth-state';
import { FlowStorageService } from '@/utils/flow-storage';
import type { GroupMemoryData } from '@/utils/group-memory-storage';
import { jsonEqual } from '@/utils/json-equal';
import { normalizeUrl } from '@/utils/normalize';
import { Storage } from '@/utils/storage';
import { testRule } from './flow-matcher';
import { createRouter } from './flow-routing';
import { GROUP_UNDO_MS } from './group-deletion';

interface Move {
    from: TabGroup;
    to: TabGroup;
    tab: TabItem;
}

async function readState(extraIds: string[] = []) {
    const groups = await Storage.get<TabGroup[]>('groups', { throwOnError: true }) ?? [];
    const ids = [...new Set([...groups.map(group => group.id), ...extraIds])];
    const data = await chrome.storage.local.get([
        'projects', 'bluet_shared_refs', 'pinSettings', 'groupMemory', 'linear_sync_data', 'todoist_sync_data', 'integration_settings',
        ...ids.flatMap(id => [`slack_mirror:${id}`, `discord_mirror:${id}`]),
    ]);
    const memory: GroupMemoryData = data.groupMemory ?? { groups: {}, urlIndex: {} };
    const projects: Project[] = data.projects ?? [];
    const excluded = new Set<string>();
    const sharedProjects = new Set<string>();
    for (const ref of data.bluet_shared_refs ?? []) {
        if (ref.type === 'project') sharedProjects.add(ref.id);
        else excluded.add(ref.id);
    }
    for (const entry of data.integration_settings?.auto_sync_groups ?? []) excluded.add(entry.groupId);
    for (const id of ids) {
        if (data.pinSettings?.pinnedGroups?.[id]?.isPinned || memory.groups[id]?.integrationState
            || data.linear_sync_data?.groups?.[id] || data.todoist_sync_data?.groups?.[id]
            || data[`slack_mirror:${id}`] || data[`discord_mirror:${id}`]) excluded.add(id);
    }
    for (const group of groups) {
        if (group.isPinned || group.locked || (group.projectId && sharedProjects.has(group.projectId))) excluded.add(group.id);
    }
    return { groups, projects, memory, excluded, sharedProjects };
}

type State = Awaited<ReturnType<typeof readState>>;

function planMoves({ groups, projects, excluded, sharedProjects }: State, rules: FlowRule[]) {
    const route = createRouter(groups, projects);
    const moves: Move[] = [];
    const outgoing = new Set<TabItem>();
    const incoming = new Map<TabGroup, TabItem[]>();
    const affected = new Set<string>();
    for (const from of groups) {
        if (excluded.has(from.id)) continue;
        for (const tab of from.tabs) {
            if (tab.pinned) continue;
            const rule = rules.find(item => testRule(item, tab));
            if (!rule) continue;
            const target = route(rule);
            if (!target || excluded.has(target.group.id) || target.group.id === from.id) continue;
            // A create-only rule must not recreate the same destination on every run.
            const to = target.group;
            if (to.projectId && sharedProjects.has(to.projectId)) continue;
            if (target.created && from.name === to.name && from.projectId === to.projectId) continue;
            moves.push({ from, to, tab });
            affected.add(from.id);
            affected.add(to.id);
            outgoing.add(tab);
            const added = incoming.get(to) ?? [];
            added.push({ ...tab, groupId: to.id });
            incoming.set(to, added);
        }
    }
    const next: TabGroup[] = [];
    let removed = 0;
    for (const group of new Set([...groups, ...incoming.keys()])) {
        if (!affected.has(group.id)) {
            next.push(group);
            continue;
        }
        const tabs = [...group.tabs.filter(tab => !outgoing.has(tab)), ...(incoming.get(group) ?? [])];
        if (tabs.length) next.push({ ...group, tabs, modified: Date.now() });
        else removed++;
    }
    return { moves, removed, next, affected };
}

export async function previewSaved() {
    const state = await readState();
    const settings = await FlowStorageService.getFlowSettings(true);
    const rules = settings.enabled ? settings.rules.filter(rule => rule.enabled).sort((a, b) => a.priority - b.priority) : [];
    return { ...planMoves(state, rules), before: state.groups, rules, projects: state.projects };
}

type Plan = Awaited<ReturnType<typeof previewSaved>>;

// Update only moved memberships. A remembered group can also hold tabs temporarily
// opened in the browser, which must survive even when its last saved tab leaves.
function moveMemory(memory: GroupMemoryData, { moves }: Plan) {
    const groups = { ...memory.groups };
    const urlIndex = { ...memory.urlIndex };
    for (const { from, to, tab } of moves) {
        const url = normalizeUrl(tab.url);
        const source = groups[from.id];
        if (source) {
            const removed = source.tabs.filter(item => item.originalId === tab.id);
            const tabs = source.tabs.filter(item => item.originalId !== tab.id);
            if (tabs.length) groups[from.id] = { ...source, tabs };
            else delete groups[from.id];
            for (const key of new Set([url, ...removed.map(item => normalizeUrl(item.url))])) {
                if (urlIndex[key] === from.id && !tabs.some(remaining => normalizeUrl(remaining.url) === key)) {
                    delete urlIndex[key];
                }
            }
        }
        const target = memory.groups[to.id];
        if (target) {
            const entry = { url: tab.url, originalId: tab.id, title: tab.title, favicon: tab.favicon };
            const tabs = groups[to.id]?.tabs ?? [];
            groups[to.id] = { ...target, tabs: [...tabs.filter(item => item.originalId !== tab.id), entry] };
            if (!urlIndex[url]) urlIndex[url] = to.id;
        }
    }
    return { groups, urlIndex };
}

function locked<T>(operation: () => Promise<T>) {
    return Storage.withKeyLock('groups', () => Storage.withKeyLock('groupMemory', operation));
}

export async function applySaved(plan: Plan) {
    const { before, next, affected, moves } = plan;
    const memory = await locked(async () => {
        const current = await readState();
        const settings = await FlowStorageService.getFlowSettings(true);
        const rules = settings.rules.filter(rule => rule.enabled).sort((a, b) => a.priority - b.priority);
        if (!moves.length || !(await getAuthState()).isPro || !settings.enabled || !jsonEqual(rules, plan.rules)
            || !jsonEqual(current.groups, before) || !jsonEqual(current.projects, plan.projects)
            || [...affected].some(id => current.excluded.has(id))
            || moves.some(({ to }) => to.projectId && current.sharedProjects.has(to.projectId))) return;
        const after = moveMemory(current.memory, plan);
        await Storage.setMany({ groups: next, groupMemory: after });
        return { before: current.memory, after };
    });
    if (!memory) return;

    const expiresAt = Date.now() + GROUP_UNDO_MS;
    let available = true;
    return {
        expiresAt,
        undo: () => locked(async () => {
            if (!available || Date.now() >= expiresAt) return false;
            const current = await readState([...affected]);
            const original = new Map(before.map(group => [group.id, group]));
            const expected = new Map(next.map(group => [group.id, group]));
            const live = new Map(current.groups.map(group => [group.id, group]));
            const groups = { ...current.memory.groups };
            const urlIndex = { ...current.memory.urlIndex };
            // Refuse a conflicting inverse instead of replacing intervening edits.
            for (const id of affected) {
                const projectId = original.get(id)?.projectId;
                if (projectId && current.sharedProjects.has(projectId)) throw new Error('Project shared');
                if (current.excluded.has(id) || !jsonEqual(expected.get(id), live.get(id))
                    || !jsonEqual(groups[id], memory.after.groups[id])) throw new Error('Group changed');
                if (memory.before.groups[id]) groups[id] = memory.before.groups[id];
                else delete groups[id];
            }
            const changedUrls = new Set([...Object.keys(memory.before.urlIndex), ...Object.keys(memory.after.urlIndex)]);
            for (const url of changedUrls) {
                if (memory.before.urlIndex[url] === memory.after.urlIndex[url]) continue;
                if (urlIndex[url] !== memory.after.urlIndex[url]) throw new Error('Memory changed');
                if (memory.before.urlIndex[url]) urlIndex[url] = memory.before.urlIndex[url];
                else delete urlIndex[url];
            }
            const restored = current.groups.filter(group => !affected.has(group.id) || original.has(group.id))
                .map(group => affected.has(group.id) ? original.get(group.id)! : group);
            before.forEach((group, index) => {
                if (!affected.has(group.id) || live.has(group.id)) return;
                const projectId = current.projects.find(project => project.id === group.projectId)?.id;
                restored.splice(index, 0, { ...group, projectId });
                if (groups[group.id]) groups[group.id] = { ...groups[group.id], projectId };
            });
            await Storage.setMany({ groups: restored, groupMemory: { groups, urlIndex } });
            available = false;
            return true;
        }),
    };
}
