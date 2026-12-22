import type { TabGroup } from '@/types/models';
export const GROUP_ACTIVITY_KEY = 'group_activity';
export type GroupActivityMap = Record<string, number>;

export function groupRecency(group: TabGroup, activity?: GroupActivityMap | null): number {
  return Math.max(activity?.[group.id] ?? 0, group.modified ?? group.created);
}
