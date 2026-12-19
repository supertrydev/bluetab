import type { AddressFailure } from '@/platform/open-saved-address';

export const QUICK_SEARCH_PAGE = 'src/quick-search/index.html';
export const QUICK_SEARCH_OPEN = 'quick-search:open';
export const QUICK_SEARCH_VIEW = 'quick-search:view:';
export const QUICK_SEARCH_HOST = 'quick-search:host:';

export type SearchKind = 'open' | 'saved' | 'group' | 'project';

export interface SearchRow {
  kind: SearchKind;
  title: string;
  detail: string;
  url?: string;
  favicon?: string;
  extra?: string;
  recent: number;
  current?: boolean;
  tabId?: number;
  groupId?: string;
  savedId?: string;
  projectId?: string;
}

export type SearchResponse =
  | { type: 'ready'; sourceWindowId: number }
  | { type: 'rows'; rows: SearchRow[]; shortcut: string }
  | { type: 'failed' }
  | { type: 'addresses'; failures: AddressFailure[]; groupingFailed?: boolean }
  | { type: 'groupingFailed' };
