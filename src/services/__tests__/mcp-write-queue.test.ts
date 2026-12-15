/**
 * Tests background MCP pickup, live delivery, and durable replay reporting.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ALARM_NAMES } from '@/config/alarms';
import { markFirstMCPPickup, pickupMCPWrites, replayLiveMCPWrite } from '../mcp-write-queue';
import { MCPServerService } from '../mcp-server-service';

jest.mock('@/utils/auth-state', () => ({
  getAccessToken: jest.fn().mockResolvedValue('session-token'),
}));

jest.mock('../mcp-server-service', () => ({
  MCPServerService: { replayWrite: jest.fn() },
}));

const TOKEN = 'session-token';
const ENDPOINT = 'https://supertry.net/api/mcp/writes';
const LEDGER_KEY = 'mcp_write_replay_ledger';
const WEEK = 7 * 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const mockReplay = jest.mocked(MCPServerService.replayWrite);

function write(index: number, queuedAt = NOW - 1000) {
  return {
    invocationId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    clientId: 'test-client',
    toolName: 'add_brain_dump',
    args: { text: `entry ${index}` },
    queuedAt,
    expiresAt: queuedAt + WEEK,
  };
}

function pending(...writes: ReturnType<typeof write>[]) {
  return new Response(JSON.stringify({ pending_writes: writes, count: writes.length }));
}

function live(item: ReturnType<typeof write>) {
  return replayLiveMCPWrite({
    type: 'mcp-replay',
    invocation_id: item.invocationId,
    client_id: item.clientId,
    tool_name: item.toolName,
    args: item.args,
    queued_at: item.queuedAt,
  }, TOKEN);
}

describe('MCP write queue', () => {
  let storage: Record<string, unknown>;
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    storage = {
      mcp_server_enabled: true,
      bluetab_auth_token: { user: { id: 'user-1' } },
      [LEDGER_KEY]: {},
    };
    const mockGet = chrome.storage.local.get as jest.Mock;
    const mockSet = chrome.storage.local.set as jest.Mock;
    mockGet.mockImplementation(async (keys: string | string[]) => structuredClone(
      Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((key) => [key, storage[key]])),
    ));
    mockSet.mockImplementation(async (changes: object) => Object.assign(storage, structuredClone(changes)));
    fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response());
    mockReplay.mockResolvedValue({ outcome: 'replayed' });
  });

  afterEach(() => jest.restoreAllMocks());

  /** MCP is already on and there is no ledger when the new version's worker loads. */
  async function updateFromOldVersion() {
    delete storage[LEDGER_KEY];
    await markFirstMCPPickup();
  }

  function postedResults() {
    return fetchMock.mock.calls.flatMap(([, init]) =>
      init?.method === 'POST' ? [JSON.parse(String(init.body)).results] : [],
    );
  }

  it('marks first-pickup writes as skipped and applies new writes after a restart', async () => {
    await updateFromOldVersion();
    const old = write(1);
    const newer = write(2);
    const skipped = { invocation_id: old.invocationId, outcome: 'lww-skipped' };
    fetchMock.mockResolvedValueOnce(pending(old)).mockResolvedValueOnce(new Response(null, { status: 503 }));

    await pickupMCPWrites();

    expect(mockReplay).not.toHaveBeenCalled();
    expect(postedResults()).toEqual([[skipped]]);
    expect(storage[LEDGER_KEY]).toMatchObject({ [old.invocationId]: { result: skipped } });
    fetchMock.mockResolvedValueOnce(pending(old, newer));

    await jest.isolateModulesAsync(async () => {
      const server = await import('../mcp-server-service');
      const queue = await import('../mcp-write-queue');
      const replay = jest.mocked(server.MCPServerService.replayWrite).mockResolvedValue({ outcome: 'replayed' });
      await queue.pickupMCPWrites();
      expect(replay.mock.calls).toEqual([
        [expect.objectContaining({ invocationId: newer.invocationId })],
      ]);
    });

    expect(postedResults()).toEqual([[skipped], [skipped, { invocation_id: newer.invocationId, outcome: 'replayed' }]]);
  });

  it('applies the waiting writes when MCP is first turned on', async () => {
    storage = { bluetab_auth_token: storage.bluetab_auth_token };
    await markFirstMCPPickup();
    const item = write(1);
    fetchMock.mockResolvedValueOnce(pending(item));
    storage.mcp_server_enabled = true;
    // The worker can restart between turning MCP on and the first pickup.
    await markFirstMCPPickup();
    await pickupMCPWrites();

    expect(postedResults()).toEqual([[{ invocation_id: item.invocationId, outcome: 'replayed' }]]);
  });

  it('still applies writes after the stored ledger is cleared', async () => {
    storage = { bluetab_auth_token: storage.bluetab_auth_token, mcp_server_enabled: true };
    const item = write(1);
    fetchMock.mockResolvedValueOnce(pending(item));
    await pickupMCPWrites();
    expect(postedResults()).toEqual([[{ invocation_id: item.invocationId, outcome: 'replayed' }]]);
  });

  it('persists an empty first pickup and applies later live writes', async () => {
    await updateFromOldVersion();
    fetchMock.mockResolvedValueOnce(pending());
    await pickupMCPWrites();
    expect(storage[LEDGER_KEY]).toEqual({});
    expect(postedResults()).toEqual([]);

    const item = write(1);
    await live(item);

    expect(mockReplay.mock.calls).toEqual([[expect.objectContaining({ invocationId: item.invocationId })]]);
    expect(postedResults()).toEqual([[{ invocation_id: item.invocationId, outcome: 'replayed' }]]);
  });

  it('picks up pending writes on worker load and applies them oldest first', async () => {
    const worker = readFileSync(resolve(__dirname, '../../background/service-worker.ts'), 'utf8');
    expect(worker).toMatch(/^void markFirstMCPPickup\(\);\nvoid pickupMCPWrites\(\);$/m);
    const older = write(1, NOW - 2000);
    const newer = write(2);
    fetchMock.mockResolvedValueOnce(pending(newer, older));

    await pickupMCPWrites();

    expect(fetchMock).toHaveBeenNthCalledWith(1, ENDPOINT, expect.objectContaining({
      method: 'GET', headers: { Authorization: `Bearer ${TOKEN}` }, signal: expect.any(AbortSignal),
    }));
    expect(mockReplay.mock.calls).toEqual([
      [expect.objectContaining({ invocationId: older.invocationId })],
      [expect.objectContaining({ invocationId: newer.invocationId })],
    ]);
    expect(postedResults()).toEqual([[
      { invocation_id: older.invocationId, outcome: 'replayed' },
      { invocation_id: newer.invocationId, outcome: 'replayed' },
    ]]);
  });

  it('skips pickup when MCP is disabled or the user is signed out', async () => {
    storage.mcp_server_enabled = false;
    await pickupMCPWrites();
    storage.mcp_server_enabled = true;
    delete storage.bluetab_auth_token;
    await pickupMCPWrites();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('applies a write only once when live delivery races the first GET', async () => {
    await updateFromOldVersion();
    const item = write(1);
    const old = write(2);
    let finishGet!: (response: Response) => void;
    const getResponse = new Promise<Response>((resolve) => { finishGet = resolve; });
    let getStarted!: () => void;
    const started = new Promise<void>((resolve) => { getStarted = resolve; });
    fetchMock.mockImplementationOnce(() => {
      getStarted();
      return getResponse;
    });

    const pickup = pickupMCPWrites();
    await started;
    const delivered = live(item);
    finishGet(pending(item, old));
    await Promise.all([pickup, delivered]);

    expect(mockReplay.mock.calls).toEqual([[expect.objectContaining({ invocationId: item.invocationId })]]);
    expect(postedResults()).toEqual([
      [{ invocation_id: old.invocationId, outcome: 'lww-skipped' }],
      [{ invocation_id: item.invocationId, outcome: 'replayed' }],
    ]);
  });

  it('applies a live write delivered while first-pickup skips are being saved', async () => {
    await updateFromOldVersion();
    const item = write(1);
    fetchMock.mockResolvedValueOnce(pending(item));
    let finishSave!: () => void;
    const waitForSave = new Promise<void>((resolve) => { finishSave = resolve; });
    let saveStarted!: () => void;
    const started = new Promise<void>((resolve) => { saveStarted = resolve; });
    (chrome.storage.local.set as jest.Mock).mockImplementationOnce(async (changes: object) => {
      saveStarted();
      await waitForSave;
      Object.assign(storage, structuredClone(changes));
    });

    const pickup = pickupMCPWrites();
    await started;
    const delivered = live(item);
    finishSave();
    await Promise.all([pickup, delivered]);

    expect(mockReplay.mock.calls).toEqual([[expect.objectContaining({ invocationId: item.invocationId })]]);
    expect(postedResults()).toEqual([[{ invocation_id: item.invocationId, outcome: 'replayed' }]]);
  });

  it('keeps first-pickup behavior when live delivery creates the ledger before a restart', async () => {
    await updateFromOldVersion();
    const item = write(1);
    const old = write(2);
    await live(item);
    expect(fetchMock).toHaveBeenCalledWith(ENDPOINT, expect.objectContaining({
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      signal: expect.any(AbortSignal),
    }));
    fetchMock.mockResolvedValueOnce(pending(item, old));
    mockReplay.mockClear();

    await jest.isolateModulesAsync(async () => {
      const server = await import('../mcp-server-service');
      const queue = await import('../mcp-write-queue');
      await queue.pickupMCPWrites();
      expect(server.MCPServerService.replayWrite).not.toHaveBeenCalled();
    });

    expect(postedResults()).toEqual([
      [{ invocation_id: item.invocationId, outcome: 'replayed' }],
      [{ invocation_id: old.invocationId, outcome: 'lww-skipped' }],
    ]);
  });

  it('reports all outcomes and sends at most 50 results per request', async () => {
    const writes = Array.from({ length: 51 }, (_, i) => write(i));
    fetchMock.mockResolvedValueOnce(pending(...writes));
    mockReplay.mockResolvedValueOnce({ outcome: 'lww-skipped' }).mockRejectedValueOnce(new Error('Write failed'));

    await pickupMCPWrites();

    const batches = postedResults();
    expect(batches.map((batch) => batch.length)).toEqual([50, 1]);
    expect(batches.flat()).toEqual(writes.map(({ invocationId }, index) => {
      if (index === 0) return { invocation_id: invocationId, outcome: 'lww-skipped' };
      if (index === 1) return { invocation_id: invocationId, outcome: 'failed', error_message: 'Write failed' };
      return { invocation_id: invocationId, outcome: 'replayed' };
    }));
  });

  it('retries a failed report without replaying the write', async () => {
    const item = write(1);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await live(item);
    expect(chrome.alarms.create).toHaveBeenCalledWith(ALARM_NAMES.MCP_WRITE_RETRY, { delayInMinutes: 5 });
    fetchMock.mockResolvedValueOnce(pending(item));

    await pickupMCPWrites();

    expect(mockReplay).toHaveBeenCalledTimes(1);
    const results = [{ invocation_id: item.invocationId, outcome: 'replayed' }];
    expect(postedResults()).toEqual([results, results]);
  });

  it('reports an interrupted invocation without calling the write handler again', async () => {
    const item = write(1);
    const interrupted = { invocation_id: item.invocationId, outcome: 'failed', error_message: 'Replay interrupted' };
    storage[LEDGER_KEY] = {
      [item.invocationId]: { userId: 'user-1', expiresAt: item.expiresAt, result: interrupted },
    };
    fetchMock.mockResolvedValueOnce(pending(item));

    await pickupMCPWrites();

    expect(mockReplay).not.toHaveBeenCalled();
    expect(postedResults()).toEqual([[interrupted]]);
  });

  it('ignores expired writes on both paths and prunes expired ledger entries', async () => {
    const expired = write(1, NOW - WEEK);
    const valid = write(2);
    storage[LEDGER_KEY] = {
      [expired.invocationId]: { userId: 'user-1', expiresAt: expired.expiresAt, result: null },
    };
    fetchMock.mockResolvedValueOnce(pending(expired, valid));

    await pickupMCPWrites();
    await live(expired);

    expect(mockReplay.mock.calls).toEqual([[expect.objectContaining({ invocationId: valid.invocationId })]]);
    expect(storage[LEDGER_KEY]).not.toHaveProperty(expired.invocationId);
    expect(postedResults()).toEqual([[{ invocation_id: valid.invocationId, outcome: 'replayed' }]]);
  });
});
