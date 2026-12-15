import type { GeneratedDelta } from './delta-tracker';
import { compactDeferredDeltas } from './sync-engine';

jest.mock('./sync-realtime', () => ({ SyncRealtime: {} }));
jest.mock('./auth-service', () => ({ AuthService: {} }));
jest.mock('./integration-service', () => ({ pushAutoSyncDeltas: jest.fn() }));

const group = (id: string, entityOp: 'add' | 'update' | 'delete', name: string | null, at: number): GeneratedDelta => ({
  storageKey: 'groups', entityId: id, entityOp, clientTimestamp: at,
  payload: { entityId: id, entityOp, data: name === null ? null : { id, name } },
});
const settings = (data: Record<string, unknown>, at: number): GeneratedDelta =>
  ({ storageKey: 'settings', payload: { data }, clientTimestamp: at });

it('keeps one waiting change per item, so editing without sync does not fill the storage', () => {
  const edits = Array.from({ length: 500 }, (_, i) => group('a', i ? 'update' : 'add', `Name ${i}`, i));
  expect(compactDeferredDeltas(edits)).toEqual([edits[499]]);
});

it('keeps deletions, merges changed settings fields and replays in the order of the last changes', () => {
  expect(compactDeferredDeltas([
    group('a', 'add', 'A', 1), settings({ theme: 'dark', language: 'tr' }, 2), group('b', 'add', 'B', 3),
    group('a', 'delete', null, 4), settings({ theme: 'light' }, 5),
  ])).toEqual([group('b', 'add', 'B', 3), group('a', 'delete', null, 4), settings({ theme: 'light', language: 'tr' }, 5)]);
});
