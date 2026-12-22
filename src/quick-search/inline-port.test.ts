import { createInlinePort, INLINE_IDLE_MS } from './inline-port';
import { QUICK_SEARCH_INLINE, type SearchResponse } from './protocol';

function fakePort() {
  return {
    onMessage: { addListener: jest.fn() },
    onDisconnect: { addListener: jest.fn() },
    disconnect: jest.fn(), postMessage: jest.fn(),
  } as unknown as jest.Mocked<chrome.runtime.Port>;
}

it('connects on query, drops old replies after worker stop, and reconnects with the current revision', () => {
  jest.useFakeTimers();
  const initial = fakePort();
  const fresh = fakePort();
  const connect = jest.fn().mockReturnValueOnce(initial).mockReturnValueOnce(fresh);
  chrome.runtime.connect = connect;
  const receive = jest.fn();
  const reset = jest.fn();
  const client = createInlinePort(receive, reset);
  const query = { type: 'query', text: 'example.com', revision: 1 } as const;
  const message: SearchResponse = { type: 'settled' };

  try {
    expect(connect).not.toHaveBeenCalled();
    client.send({ type: 'choose', index: 1 });
    expect(connect).not.toHaveBeenCalled();
    client.send(query);
    expect(connect).toHaveBeenCalledWith({ name: QUICK_SEARCH_INLINE });
    expect(initial.postMessage).toHaveBeenCalledWith(query);
    (initial.onDisconnect.addListener as jest.Mock).mock.calls[0][0]();
    (initial.onMessage.addListener as jest.Mock).mock.calls[0][0](message);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(receive).not.toHaveBeenCalled();

    client.send({ ...query, revision: 2 });
    expect(fresh.postMessage).toHaveBeenCalledWith({ ...query, revision: 2 });
    (fresh.onMessage.addListener as jest.Mock).mock.calls[0][0](message);
    expect(receive).toHaveBeenCalledWith(message);
    jest.advanceTimersByTime(INLINE_IDLE_MS);
    expect(fresh.disconnect).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); }
});
