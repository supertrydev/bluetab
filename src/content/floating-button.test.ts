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
        if (message.type === 'GET_FLOATING_BUTTON_SETTINGS') respond({ floatingButtonEnabled: true });
        return Promise.resolve();
      }),
      onMessage: { addListener: jest.fn(), removeListener: jest.fn() },
    },
    storage: { onChanged: { addListener: jest.fn(), removeListener: jest.fn() } },
  };
}

beforeEach(() => {
  jest.useFakeTimers();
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
