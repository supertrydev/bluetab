import { BRAIN_DUMP_INBOX_KEY } from '@/types/adhd';

let pendingInboxWrite: Promise<unknown> = Promise.resolve();

/** Serializes Brain Dump inbox writes across the worker and every extension page. */
export async function withInboxWriteLock<T>(write: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks) return await locks.request(BRAIN_DUMP_INBOX_KEY, write);
  const next = pendingInboxWrite.catch(() => {}).then(write);
  pendingInboxWrite = next;
  return next;
}
