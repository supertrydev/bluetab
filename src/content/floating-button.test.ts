/** @jest-environment jsdom */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { transpileModule } from 'typescript';

const source = readFileSync(resolve(__dirname, 'floating-button.ts'), 'utf8');
const inject = new Function('chrome', transpileModule(source, {}).outputText);
const host = () => document.getElementById('bluetab-floating-button-host');

function context(version: string) {
  return {
    runtime: {
      id: 'bluetab' as string | undefined,
      getManifest: () => ({ version }),
      getURL: (path: string) => `chrome-extension://bluetab/${path}`,
      sendMessage: jest.fn((message, respond) => {
        respond?.(message.type === 'GET_FLOATING_BUTTON_SETTINGS' ? { floatingButtonEnabled: true } : {});
        return Promise.resolve();
      }),
      onMessage: { addListener: jest.fn(), removeListener: jest.fn() },
    },
    storage: { onChanged: { addListener: jest.fn(), removeListener: jest.fn() } },
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  // jsdom has no matchMedia.
  window.matchMedia = jest.fn(() => ({ matches: false, addEventListener: jest.fn() })) as unknown as typeof window.matchMedia;
  document.documentElement.removeAttribute('data-bluetab-floating-button-hidden');
  delete (window as Window & { __bluetabFloatingButton?: unknown }).__bluetabFloatingButton;
});

afterEach(() => {
  document.dispatchEvent(new Event('bluetab:floating-button-replace'));
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('removes the old host and listeners before mounting one current button', async () => {
  const old = context('2.3.0');
  const current = context('2.3.1');
  inject(old);
  await jest.advanceTimersByTimeAsync(0);
  const previousHost = host();
  expect(previousHost).not.toBeNull();

  inject(current);
  inject(current);
  expect(host()).toBeNull();
  await jest.advanceTimersByTimeAsync(0);
  expect(previousHost?.isConnected).toBe(false);
  expect(document.querySelectorAll('#bluetab-floating-button-host')).toHaveLength(1);
  expect(old.runtime.onMessage.removeListener).toHaveBeenCalledWith(old.runtime.onMessage.addListener.mock.calls[0][0]);
  expect(old.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
  expect(current.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
});

it('changes theme without rebuilding the button when other settings stay the same', async () => {
  const current = context('2.3.0');
  inject(current);
  await jest.advanceTimersByTimeAsync(0);
  const mounted = host();
  expect(mounted?.dataset.theme).toBe('light');

  const settings = { floatingButtonEnabled: true, theme: 'dark' };
  current.storage.onChanged.addListener.mock.calls[0][0]({ settings: { newValue: settings } }, 'local');
  current.runtime.onMessage.addListener.mock.calls[0][0]({ type: 'FLOATING_BUTTON_SETTINGS_CHANGED', settings });
  await jest.advanceTimersByTimeAsync(0);
  expect(host()).toBe(mounted);
  expect(mounted?.dataset.theme).toBe('dark');

  current.runtime.onMessage.addListener.mock.calls[0][0]({
    type: 'FLOATING_BUTTON_SETTINGS_CHANGED',
    settings: { ...settings, floatingButtonPosition: 'top-left' },
  });
  await jest.advanceTimersByTimeAsync(0);
  expect(host()).not.toBe(mounted);
  expect(host()?.dataset.theme).toBe('dark');
});

it('keeps a button hidden for the same document across versions', async () => {
  const shadow = jest.spyOn(Element.prototype, 'attachShadow');
  inject(context('2.3.0'));
  await jest.advanceTimersByTimeAsync(0);
  const root = shadow.mock.results[0].value as ShadowRoot;
  root.querySelector<HTMLButtonElement>('.bluetab-fab-dismiss')!.click();
  expect(host()).toBeNull();

  const current = context('2.3.1');
  inject(current);
  await jest.advanceTimersByTimeAsync(0);
  expect(host()).toBeNull();
  expect(current.runtime.onMessage.addListener).not.toHaveBeenCalled();
});

it('stops using an invalidated extension context even without reinjection', async () => {
  const old = context('2.3.0');
  inject(old);
  await jest.advanceTimersByTimeAsync(0);
  old.runtime.id = undefined;
  old.runtime.sendMessage.mockClear();
  window.dispatchEvent(new Event('popstate'));
  expect(host()).toBeNull();
  expect(old.runtime.sendMessage).not.toHaveBeenCalled();
});
