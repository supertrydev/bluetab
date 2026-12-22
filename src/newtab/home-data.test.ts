import { resolveNewTabBackground, resolveNewTabFocus, validateNewTabHome } from '@/config/new-tab';
import type { TabGroup } from '@/types/models';
import type { Reminder } from '@/types/productivity';
import { recentGroups, upcomingReminders } from './home-data';

const makeGroup = (id: string, modified: number, locked = false): TabGroup => ({
  id, name: id, created: 0, modified, locked,
  tabs: Array.from({ length: 5 }, (_, n) => ({ id: String(n), url: 'https://site.test/' + n, title: String(n), timestamp: n, groupId: id })),
});

it('returns the three most recent groups and omits all tab information for locked groups', () => {
  const groups = [makeGroup('old', 1), makeGroup('locked', 3, true), makeGroup('new', 10), makeGroup('used', 2)];
  const [used, recent, locked] = recentGroups(groups, { used: 12 });
  expect([used.id, recent.id, locked.id]).toEqual(['used', 'new', 'locked']);
  expect(used.tabCount).toBe(5);
  expect(used.sites).toHaveLength(4);
  expect(locked).toEqual({ id: 'locked', name: 'locked', recent: 3 });
  expect(recentGroups([])).toEqual([]);
});

it('returns the next three reminders in order and leaves out the past ones', () => {
  const now = 1000;
  const at = (fireAt: number) => ({ fireAt } as Reminder);
  const [first, second, third] = [at(now + 1), at(now + 5), at(now + 90_000_000)];
  expect(upcomingReminders([at(500), at(now), third, at(third.fireAt + 1), second, first], now)).toEqual([first, second, third]);
  expect(upcomingReminders([at(now)], now)).toEqual([]);
});

it('keeps only supported boolean settings and treats missing values as defaults', () => {
  expect(validateNewTabHome(undefined)).toEqual({});
  expect(validateNewTabHome([false])).toEqual({});
  expect(validateNewTabHome({ clock: false, quickNote: true, recentGroups: 'false', reminders: null, unknown: false }))
    .toEqual({ clock: false, quickNote: true });
});

it.each([undefined, null, 1, '', 'address-bar', {}])('defaults invalid or missing focus %j to the search box', input => {
  expect(resolveNewTabFocus(input)).toBe('searchBox');
  expect(resolveNewTabFocus(validateNewTabHome({ focus: input }).focus)).toBe('searchBox');
});

it('keeps the address-bar preference with the home switches through validation', () => {
  expect(validateNewTabHome({ focus: 'addressBar', clock: false })).toEqual({ focus: 'addressBar', clock: false });
  expect(resolveNewTabFocus('addressBar')).toBe('addressBar');
});

it('starts with the pearl background and keeps only known ones', () => {
  expect(resolveNewTabBackground(undefined)).toBe('pearl');
  expect(validateNewTabHome({ background: 'https://site.test/a.png' })).toEqual({ background: 'pearl' });
  expect(validateNewTabHome({ background: 'plain' })).toEqual({ background: 'plain' });
});
