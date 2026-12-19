import { actionShortcuts, keyCaps, shortcutAction } from './shortcuts';
import type { SearchKind, SearchRow } from './protocol';

const row = (kind: SearchKind): SearchRow => ({ kind, recent: 0, title: '', detail: '' });

it('shows platform key caps without stealing a product shortcut', () => {
  expect(keyCaps(actionShortcuts.copyAddress, true)).toEqual(['⌘', '⇧', 'C']);
  expect(keyCaps(actionShortcuts.addFavorite, false)).toEqual(['Ctrl', 'Shift', 'F']);
  expect(keyCaps('+', false)).toEqual(['+']);
  expect(actionShortcuts.saveGroup).toBeUndefined();
  expect(Object.values(actionShortcuts)).not.toContain('Alt+S');
});

it('limits shortcuts to available actions on the selected target', () => {
  expect(shortcutAction(row('group'), 'Ctrl+Enter')).toBe('restoreGroup');
  expect(shortcutAction({ ...row('group'), locked: true }, 'Ctrl+Enter')).toBeUndefined();
  expect(shortcutAction(row('archive'), 'Ctrl+Enter')).toBe('restoreArchive');
  expect(shortcutAction(row('note'), 'Ctrl+Shift+C')).toBeUndefined();
  expect(shortcutAction({ ...row('open'), transient: true }, 'Ctrl+Shift+F')).toBeUndefined();
  expect(shortcutAction({ ...row('open'), favorite: true }, 'Ctrl+Shift+F')).toBe('removeFavorite');
  expect(shortcutAction(row('project'), 'Ctrl+Shift+F')).toBe('addFavorite');
  for (const kind of ['saved', 'archivedTab', 'bookmark', 'history'] as const) {
    expect(shortcutAction(row(kind), 'Ctrl+Enter')).toBe('openBackground');
    expect(shortcutAction(row(kind), 'Ctrl+Shift+C')).toBe('copyAddress');
  }
});
