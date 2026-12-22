import type { FlowRule } from '@/types/flow';
import type { Project, TabGroup } from '@/types/models';

export function existingTarget(rule: FlowRule, groups: TabGroup[]) {
    const { action } = rule;
    if (action.type === 'add_to_existing_group') return groups.find(group => group.id === action.targetGroupId);
    if (action.type === 'add_to_or_create') {
        const name = (action.newGroupName || rule.name).toLowerCase();
        return groups.find(group => group.name.toLowerCase() === name);
    }
}

/** Resolve against the original groups throughout a batch. New groups are shared
 * by name and project, without changing the destination of subsequent rules. */
export function createRouter(groups: TabGroup[], projects: Project[]) {
    const pending = new Map<string, TabGroup>();
    const routes = new Map<FlowRule, { group: TabGroup; created: boolean }>();
    return (rule: FlowRule) => {
        if (routes.has(rule)) return routes.get(rule);
        const { action } = rule;
        const target = existingTarget(rule, groups);
        if (!target && action.type === 'add_to_existing_group') return;
        const name = action.newGroupName || rule.name;
        const projectId = projects.find(project => project.id === action.projectId)?.id;
        const key = JSON.stringify([name, projectId]);
        const group = target ?? pending.get(key) ?? {
            id: crypto.randomUUID(), name, projectId, color: action.groupColor,
            tabs: [], created: Date.now(), modified: Date.now(),
        };
        if (!target) pending.set(key, group);
        const result = { group, created: !target };
        routes.set(rule, result);
        return result;
    };
}
