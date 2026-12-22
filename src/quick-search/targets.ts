import type { CommandId } from './commands';
import type { SearchRow } from './protocol';

export type Target =
  | { kind: 'open'; tabId: number }
  | { kind: 'address'; url: string; title: string; preferOpen?: boolean }
  | { kind: 'saved'; groupId: string; tabId: string }
  | ({ [K in 'group' | 'project' | 'note' | 'archive' | 'bookmark']: { kind: K; id: string } }['group' | 'project' | 'note' | 'archive' | 'bookmark'])
  | { kind: 'archivedTab'; archiveId: string; tabId: string }
  | { kind: 'history'; url: string }
  | { kind: 'command'; id: CommandId }
  | { kind: 'link'; id: string; query: string }
  | { kind: 'web' | 'capture' | 'calculator'; text: string };

export interface SearchCandidate {
  row: SearchRow;
  target: Target;
  key?: string;
}

export function candidate(target: Target, title: string, detail = '', recent = 0, extra: Partial<SearchRow> = {}, key?: string): SearchCandidate {
  return { row: { kind: target.kind, title: title.slice(0, 300), detail: detail.slice(0, 500), recent, ...extra }, target, key };
}
