/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18n, t, type SupportedLanguage } from '@/i18n';
import { StatsService } from '@/services/stats-service';
import { LOCAL_SITE } from '@/services/stats-sites';
import { Storage } from '@/utils/storage';
import { StatsDashboard } from './StatsDashboard';

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
  jest.useFakeTimers({ now: new Date(2026, 10, 28, 12) });
  jest.spyOn(Storage, 'get').mockResolvedValue(null);
  jest.mocked(chrome.tabs.query).mockResolvedValue([]);
});

afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function renderLeadingSite(site: string, language: SupportedLanguage) {
  jest.spyOn(StatsService, 'getState').mockResolvedValue({
    optOut: false,
    baselineComputed: true,
    daily: [{
      date: '2026-11-28', tabsCreated: 0, tabsRemoved: 0, tabsActivated: 0, domainCounts: {}, groupsSaved: 0,
      activeMs: 60_000, activeBySite: { [site]: 60_000 },
    }],
  });
  await initI18n({ language });
  await act(async () => root.render(<StatsDashboard sidebarTrigger={null} />));
  return Array.from(container.querySelectorAll('h2'))
    .find(heading => heading.textContent === t('options.stats.cards.mostTime'))!.closest('section')!;
}

it('shows the same decorative favicon as the top sites list and falls back to a letter on error', async () => {
  const card = await renderLeadingSite('example.com', 'en');
  const name = card.querySelector('bdi')!;
  const image = name.parentElement!.querySelector('img')!;
  expect(name.textContent).toBe('Example');
  expect(image.getAttribute('src')).toMatch(/^chrome-extension:\/\/test-extension-id\/_favicon\//);
  expect(image.getAttribute('src')).toBe(container.querySelector('ol li img')?.getAttribute('src'));
  expect(image.getAttribute('alt')).toBe('');
  const icon = image.parentElement!;
  expect(icon.getAttribute('aria-hidden')).toBe('true');

  await act(async () => { image.dispatchEvent(new Event('error')); });
  expect(icon.querySelector('img')).toBeNull();
  expect(icon.textContent).toBe('E');
});

it('shows a decorative letter without an image for Local in RTL', async () => {
  const card = await renderLeadingSite(LOCAL_SITE, 'ar');
  const name = card.querySelector('bdi')!;
  const local = t('options.stats.local');
  expect(card.closest('[dir]')?.getAttribute('dir')).toBe('rtl');
  expect(name.textContent).toBe(local);
  expect(name.previousElementSibling?.getAttribute('aria-hidden')).toBe('true');
  expect(name.previousElementSibling?.textContent).toBe(Array.from(local)[0]);
  expect(card.querySelector('img')).toBeNull();
});
