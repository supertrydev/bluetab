import type { TabGroup } from '@/types/models';
import { Storage } from '@/utils/storage';
import { removeInvalidGroupProjects } from './group-project-cleanup';

const group = (id: string, projectId?: unknown) => ({ id, name: id, tabs: [], created: 1, modified: 1, ...(projectId !== undefined && { projectId }) }) as TabGroup;

afterEach(() => jest.restoreAllMocks());

it('drops a stored click event from the project field and keeps real projects', async () => {
  jest.spyOn(Storage, 'get').mockResolvedValue([group('a', { _reactName: 'onClick' }), group('b', 'work'), group('c')]);
  const set = jest.spyOn(Storage, 'set').mockResolvedValue();
  await removeInvalidGroupProjects();
  const saved = set.mock.calls[0][1] as TabGroup[];
  expect(saved[0]).toEqual({ ...group('a'), modified: expect.any(Number) });
  expect(saved.slice(1)).toEqual([group('b', 'work'), group('c')]);
});

it('writes nothing when every project is valid', async () => {
  jest.spyOn(Storage, 'get').mockResolvedValue([group('b', 'work'), group('c')]);
  const set = jest.spyOn(Storage, 'set').mockResolvedValue();
  await removeInvalidGroupProjects();
  expect(set).not.toHaveBeenCalled();
});
