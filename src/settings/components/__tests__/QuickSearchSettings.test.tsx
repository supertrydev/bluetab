/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { initI18n } from '@/i18n';
import { defaultQuickSearchSettings } from '@/quick-search/preferences';
import { getQuickSearchSettings, hasQuickSearchPermission, setQuickSearchSource } from '@/quick-search/settings';
import { QuickSearchSettings } from '../QuickSearchSettings';

jest.mock('@/components/Toast', () => ({ toast: { error: jest.fn() } }));
jest.mock('@/quick-search/settings', () => ({
  getQuickSearchSettings: jest.fn(),
  getQuickSearchShortcut: async () => ({ shortcut: 'Alt+J' }),
  hasQuickSearchPermission: jest.fn(),
  visibleQuickReferences: async () => [],
  setQuickSearchSource: jest.fn(),
}));

it('only shows enabled sources with permission, including after denial and removal', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await initI18n({ language: 'en' });
  const removed = { addListener: jest.fn(), removeListener: jest.fn() };
  const changed = { addListener: jest.fn(), removeListener: jest.fn() };
  const permissions = chrome.permissions;
  const onChanged = chrome.storage.onChanged;
  Object.assign(chrome, { permissions: { onRemoved: removed, onAdded: { addListener: jest.fn(), removeListener: jest.fn() } } });
  Object.assign(chrome.storage, { onChanged: changed });
  const prefs = defaultQuickSearchSettings();
  jest.mocked(getQuickSearchSettings).mockResolvedValue(prefs);
  jest.mocked(hasQuickSearchPermission).mockResolvedValue(false);
  jest.mocked(setQuickSearchSource).mockResolvedValue(false);
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(<QuickSearchSettings />));
    expect(container.textContent).toContain('AltJ');
    const history = container.querySelector<HTMLButtonElement>('[role=switch][aria-label="History"]')!;
    expect(setQuickSearchSource).not.toHaveBeenCalled();
    await act(async () => history.click());
    expect(setQuickSearchSource).toHaveBeenCalledWith('history', true);
    expect(history.getAttribute('aria-checked')).toBe('false');
    jest.mocked(getQuickSearchSettings).mockResolvedValue({ ...prefs, history: true });
    jest.mocked(hasQuickSearchPermission).mockResolvedValue(true);
    await act(async () => changed.addListener.mock.calls[0][0]({ quickSearchSettings: {} }, 'local'));
    expect(history.getAttribute('aria-checked')).toBe('true');
    jest.mocked(hasQuickSearchPermission).mockResolvedValue(false);
    await act(async () => removed.addListener.mock.calls[0][0]({ permissions: ['history'] }));
    expect(history.getAttribute('aria-checked')).toBe('false');
  } finally {
    await act(async () => root.unmount());
    Object.assign(chrome, { permissions });
    Object.assign(chrome.storage, { onChanged });
  }
});
