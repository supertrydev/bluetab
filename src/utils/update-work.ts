import { IS_FIREFOX } from '@/platform/browser-target';

const active = new Set<Promise<unknown>>();
let started = 0;

export function hasUpdateWork(): boolean {
  return active.size > 0;
}

export function updateWorkStarted(): number {
  return started;
}

export function waitForUpdateWork(): Promise<PromiseSettledResult<unknown>[]> {
  return Promise.allSettled(active);
}

export async function trackUpdateWork<T>(run: () => Promise<T>): Promise<T> {
  if (IS_FIREFOX) return run();
  const work = Promise.resolve().then(run);
  active.add(work);
  started++;
  try {
    return await work;
  } finally {
    active.delete(work);
  }
}
