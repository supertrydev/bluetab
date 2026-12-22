export const QUICK_SEARCH_INLINE = 'bluetab:quick-search-inline';
import type { AddressFailure } from '@/platform/open-saved-address';
import type { Filter } from './query';

export const QUICK_SEARCH_PAGE = 'src/quick-search/index.html';
export const QUICK_SEARCH_OPEN = 'quick-search:open';
export const QUICK_SEARCH_VIEW = 'quick-search:view:';
export const QUICK_SEARCH_HOST = 'quick-search:host:';
export const QUERY_LIMIT = 2000;

export type SearchKind = 'open' | 'saved' | 'group' | 'project' | 'note' | 'archive' | 'archivedTab'
  | 'command' | 'bookmark' | 'history' | 'link' | 'address' | 'calculator' | 'web' | 'capture';

export interface SearchRow {
  index?: number;
  kind: SearchKind;
  title: string;
  detail: string;
  url?: string;
  favicon?: string;
  extra?: string;
  recent: number;
  current?: boolean;
  locked?: boolean;
  tabCount?: number;
  pinned?: boolean;
  muted?: boolean;
  transient?: boolean;
  /** Firefox: the page must open the sidebar itself, during the key press. */
  sidebar?: boolean;
  favorite?: boolean;
  shortName?: string;
  label?: string;
  usage?: { count: number; last: number };
}

export interface SearchAction {
  id: string;
  shortcut?: string;
  title?: string;
  label?: string;
}

export type SearchRequest =
  | { type: 'painted' | 'close' | 'undo' | 'fileSettings' }
  | { type: 'query'; text: string; filter?: Filter; revision: number }
  | { type: 'actions'; index: number }
  | { type: 'choose'; index: number; revision?: number; action?: string; value?: string; sidebar?: boolean };

export type SearchResponse =
  | { type: 'settled' }
  | { type: 'ready'; privateWindow: boolean; toolbar?: boolean }
  | { type: 'rows'; rows: SearchRow[]; shortcut?: string; replace?: boolean }
  | { type: 'queryRows'; rows: SearchRow[]; revision: number; lastIndex?: number }
  | { type: 'actions'; index: number; actions: SearchAction[]; level?: 'groups' }
  | { type: 'sources'; bookmarks: boolean; history: boolean; attachment?: string }
  | { type: 'clipboard'; text: string; number?: boolean }
  | { type: 'compose' | 'opened' }
  | { type: 'done'; label: string; undoUntil?: number }
  | { type: 'failed' }
  | { type: 'addresses'; failures: AddressFailure[]; groupingFailed?: boolean }
  | { type: 'groupingFailed' };
