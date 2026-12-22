import { groupRecency, type GroupActivityMap } from '@/utils/group-recency';
import { activeReminders } from '@/utils/reminder-display';
import type { TabGroup } from '@/types/models';
import type { Reminder } from '@/types/productivity';

export function recentGroups(groups: TabGroup[], activity?: GroupActivityMap) {
  return groups.map(group => ({
    id: group.id, name: group.name, recent: groupRecency(group, activity),
    ...(!group.locked && { tabCount: group.tabs.length, sites: group.tabs.slice(0, 4) }),
  })).sort((a, b) => b.recent - a.recent).slice(0, 3);
}

export function nextReminder(reminders: Reminder[], now = Date.now()) {
  const [first] = activeReminders(reminders, now);
  return first && first.fireAt - now <= 86_400_000 ? first : undefined;
}
