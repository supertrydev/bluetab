import { Suspense, lazy } from 'react';

const LazyPomodoroStatus = lazy(async () => {
  const [module] = await Promise.all([
    import('@/components/PomodoroStatus'),
    import('@/i18n').then(({ initI18n }) => initI18n()),
  ]);
  return { default: module.PomodoroStatus };
});

/** Loads the timer bar and the full translations only while a timer runs. */
export function PomodoroStatusDeferred() {
  return <Suspense fallback={null}><LazyPomodoroStatus /></Suspense>;
}
