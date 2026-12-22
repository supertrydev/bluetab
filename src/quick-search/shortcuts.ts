import type { SearchRow } from './protocol';

export function keyCaps(shortcut: string, mac = /Mac/.test(navigator.platform)): string[] {
  const symbols: Record<string, string> = { Ctrl: '⌘', Command: '⌘', Shift: '⇧', Alt: '⌥', MacCtrl: '⌃' };
  if (shortcut === '+') return ['+'];
  return shortcut.split('+').filter(Boolean).map(key => mac ? symbols[key] ?? key : key);
}

export const actionShortcuts: Record<string, string> = {
  copyAddress: 'Ctrl+Shift+C',
  addFavorite: 'Ctrl+Shift+F',
  removeFavorite: 'Ctrl+Shift+F',
  restoreGroup: 'Ctrl+Enter',
  restoreArchive: 'Ctrl+Enter',
  openBackground: 'Ctrl+Enter',
};

export function shortcutAction(row: SearchRow, chord: string) {
  if (chord === actionShortcuts.addFavorite && !row.transient) return row.favorite ? 'removeFavorite' : 'addFavorite';
  if (chord === actionShortcuts.copyAddress && ['open', 'saved', 'archivedTab', 'bookmark', 'history', 'address', 'link'].includes(row.kind)) {
    return 'copyAddress';
  }
  if (chord !== actionShortcuts.openBackground) return;
  if (row.kind === 'group' && !row.locked) return 'restoreGroup';
  if (row.kind === 'archive') return 'restoreArchive';
  if (['saved', 'archivedTab', 'bookmark', 'history'].includes(row.kind)) return 'openBackground';
}
