import type { TabGroup } from '@/types/models';
import { Storage } from '@/utils/storage';

/**
 * Up to 2.3.0 the manager's "Save Current Tabs" button stored its click event
 * as the new group's project. Such groups have no project.
 */
export async function removeInvalidGroupProjects(): Promise<void> {
  await Storage.atomicUpdate<TabGroup[]>('groups', current => {
    const groups = current ?? [];
    if (groups.every(group => group.projectId == null || typeof group.projectId === 'string')) return groups;
    return groups.map(group => {
      if (group.projectId == null || typeof group.projectId === 'string') return group;
      const { projectId: _event, ...rest } = group;
      return { ...rest, modified: Date.now() };
    });
  }, [], { skipUnchanged: true, throwOnError: true });
}
