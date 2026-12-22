/** @jest-environment jsdom */
import { readFileSync } from 'node:fs';
import type { SearchResponse } from './protocol';

let finishI18n: () => void;
let ready = false;
jest.mock('@/i18n', () => ({
  // As in i18next: there is no text before the language file is loaded.
  t: (key: string) => ready ? key : undefined,
  initI18n: () => new Promise<void>(resolve => { finishI18n = () => { ready = true; resolve(); }; }),
  getLocaleTag: () => 'tr-TR',
  setDocumentTitle: jest.fn(),
}));

it('shows the first results even if they arrive before the language file', async () => {
  const page = new DOMParser().parseFromString(readFileSync('src/newtab/app.html', 'utf8'), 'text/html');
  document.body.innerHTML = page.body.innerHTML;
  window.matchMedia = jest.fn(() => ({ matches: false, addEventListener: jest.fn() })) as never;
  let answer!: (message: SearchResponse) => void;
  const postMessage = jest.fn();
  chrome.runtime.connect = jest.fn(() => ({
    postMessage, disconnect: jest.fn(),
    onMessage: { addListener: (listener: typeof answer) => { answer = listener; } },
    onDisconnect: { addListener: jest.fn() },
  })) as never;
  const { mountSearch } = await import('./controller');
  const input = document.querySelector<HTMLInputElement>('#query')!;
  input.value = 'ferry';
  mountSearch();
  const { revision } = postMessage.mock.calls[0][0];
  answer({ type: 'rows', rows: [{ kind: 'saved', title: 'Ferry times', detail: 'Island trip', recent: 0, index: 0 }] });
  answer({
    type: 'queryRows', revision,
    rows: [{ kind: 'web', title: 'ferry', detail: '', label: 'searchWeb', recent: 0, index: 1 }],
  });
  answer({ type: 'settled' });
  expect(document.querySelectorAll('[role=option]')).toHaveLength(0);

  finishI18n();
  await new Promise(resolve => setTimeout(resolve));
  const text = [...document.querySelectorAll('[role=option]')].map(row => row.textContent);
  expect(text).toHaveLength(2);
  expect(text[0]).toContain('searchWeb');
  expect(text[1]).toContain('Ferry times');

  // The side panel opened beside the page: the next search starts empty.
  answer({ type: 'opened' });
  expect(input.value).toBe('');
});
