/** @jest-environment jsdom */
import { listenForBrainDumpShortcut, openBrainDumpOnOwnPage } from './own-page-brain-dump';

const origin = 'chrome-extension://bluetab/';
const tab = (url: string) => ({ id: 7, url }) as chrome.tabs.Tab;
const sendMessage = jest.fn();

beforeEach(() => {
  sendMessage.mockReset();
  chrome.runtime.getURL = jest.fn(path => origin + path) as typeof chrome.runtime.getURL;
  chrome.tabs.sendMessage = sendMessage as typeof chrome.tabs.sendMessage;
});

it('leaves web pages to script injection', async () => {
  await expect(openBrainDumpOnOwnPage(tab('https://example.com/'))).resolves.toBe(false);
  expect(sendMessage).not.toHaveBeenCalled();
});

it('reports whether the Bluetab page opened the note window', async () => {
  sendMessage.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('No receiver')).mockResolvedValueOnce(undefined);
  const page = tab(origin + 'src/options/index.html');
  await expect(openBrainDumpOnOwnPage(page)).resolves.toBe(true);
  expect(sendMessage).toHaveBeenCalledWith(7, { action: 'brain-dump:open-here' }, { frameId: 0 });
  await expect(openBrainDumpOnOwnPage(page)).resolves.toBe(false);
  await expect(openBrainDumpOnOwnPage(page)).resolves.toBe(false);
});

it('loads the note window only for its own message', () => {
  const add = jest.spyOn(chrome.runtime.onMessage, 'addListener').mockImplementation(() => {});
  listenForBrainDumpShortcut();
  const listener = add.mock.calls[0][0] as (message: unknown, sender: unknown, respond: jest.Mock) => unknown;
  const respond = jest.fn();
  listener({ action: 'something-else' }, {}, respond);
  expect(document.querySelector('script')).toBeNull();
  listener({ action: 'brain-dump:open-here' }, {}, respond);
  expect(document.querySelector('script')?.src).toBe(origin + 'src/content/brain-dump-modal.js');
  expect(respond).toHaveBeenCalledWith(true);
  add.mockRestore();
});
