/**
 * @module services/mcp-write-queue
 *
 * Replays Supertry writes from the pending queue and realtime stream in the
 * background. The local ledger tracks claimed invocations and unsent results.
 */

import { z } from 'zod';
import { ALARM_NAMES } from '@/config/alarms';
import { config } from '@/config/config';
import type { StoredAuthData } from '@/types/auth';
import { MCPReplayEventSchema, type MCPReplayEvent } from '@/types/sync';
import { getAccessToken } from '@/utils/auth-state';
import { MCPServerService, type ReplayOutcome } from './mcp-server-service';

const LEDGER_KEY = 'mcp_write_replay_ledger';
const QUEUE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const REPORT_BATCH_SIZE = 50;
const REQUEST_TIMEOUT_MS = 15_000;

const PendingWritesSchema = z.object({
  pending_writes: z.array(z.object({
    queuedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int(),
  }).loose()),
});
const InvocationIdSchema = z.uuid();

type ReplaySession = { userId: string; token: string };
type ReplayResult = ReplayOutcome & { invocation_id: string };
type Ledger = Record<string, {
  userId: string;
  expiresAt: number;
  result: ReplayResult | null;
}>;

let replayTasks = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  replayTasks = replayTasks.then(task).catch((error) => {
    console.warn('[MCPWriteQueue] Replay or reporting failed:', error);
    chrome.alarms.create(ALARM_NAMES.MCP_WRITE_RETRY, { delayInMinutes: 5 });
  });
  return replayTasks;
}

async function getReplaySession(): Promise<ReplaySession | null> {
  const authKey = config.storage.keys.authToken;
  const stored = await chrome.storage.local.get(['mcp_server_enabled', authKey]);
  const userId = (stored[authKey] as StoredAuthData | undefined)?.user?.id;
  if (stored.mcp_server_enabled !== true || !userId) return null;

  const token = await getAccessToken();
  return token ? { userId, token } : null;
}

async function requestWrites(token: string, results?: ReplayResult[]): Promise<Response> {
  const response = await fetch(`${config.supertry.mcpUrl}/writes`, {
    method: results ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(results && { 'Content-Type': 'application/json' }),
    },
    body: results ? JSON.stringify({ results }) : undefined,
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`MCP writes request returned ${response.status}`);
  return response;
}

function saveLedger(ledger: Ledger): Promise<void> {
  return chrome.storage.local.set({ [LEDGER_KEY]: ledger });
}

async function loadLedger(): Promise<Ledger> {
  const stored = await chrome.storage.local.get(LEDGER_KEY);
  const ledger: Ledger = stored[LEDGER_KEY] ?? {};
  const now = Date.now();
  const expired = Object.keys(ledger).filter((id) => !ledger[id].result && ledger[id].expiresAt <= now);
  if (expired.length > 0) {
    for (const id of expired) delete ledger[id];
    await saveLedger(ledger);
  }
  return ledger;
}

function parseReplay(rawEvent: unknown): MCPReplayEvent | null {
  const parsed = MCPReplayEventSchema.safeParse(rawEvent);
  if (!parsed.success || !InvocationIdSchema.safeParse(parsed.data.invocationId).success) return null;
  return { ...parsed.data, invocationId: parsed.data.invocationId.toLowerCase() };
}

async function applyReplay(event: MCPReplayEvent, userId: string, ledger: Ledger): Promise<void> {
  const id = event.invocationId;
  const expiresAt = event.queuedAt + QUEUE_LIFETIME_MS;
  if (expiresAt <= Date.now() || ledger[id]) return;

  // Claim before calling the handler. If the worker stops mid-write, the next
  // run reports the interruption because the handler may already have mutated data.
  const record: Ledger[string] = {
    userId,
    expiresAt,
    result: { invocation_id: id, outcome: 'failed', error_message: 'Replay interrupted' },
  };
  await saveLedger({ ...ledger, [id]: record });
  ledger[id] = record;

  let result: ReplayOutcome;
  try {
    result = await MCPServerService.replayWrite(event) ?? { outcome: 'failed' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result = { outcome: 'failed', error_message: message.slice(0, 200) };
  }
  record.result = { invocation_id: id, ...result };
  await saveLedger(ledger);
}

async function reportResults(session: ReplaySession, ledger: Ledger): Promise<void> {
  const results = Object.values(ledger).flatMap(({ userId, result }) =>
    userId === session.userId && result ? [result] : [],
  );
  for (let offset = 0; offset < results.length; offset += REPORT_BATCH_SIZE) {
    const batch = results.slice(offset, offset + REPORT_BATCH_SIZE);
    await requestWrites(session.token, batch);
    for (const { invocation_id } of batch) {
      if (ledger[invocation_id].expiresAt <= Date.now()) delete ledger[invocation_id];
      else ledger[invocation_id].result = null;
    }
    await saveLedger(ledger);
  }
}

export function pickupMCPWrites(): Promise<void> {
  return enqueue(async () => {
    const session = await getReplaySession();
    if (!session) return;
    const ledger = await loadLedger();
    try {
      const response = await requestWrites(session.token);
      const { pending_writes } = PendingWritesSchema.parse(await response.json());
      pending_writes.sort((a, b) => a.queuedAt - b.queuedAt);
      for (const write of pending_writes) {
        if (write.expiresAt <= Date.now()) continue;
        const event = parseReplay({ ...write, type: 'mcp-replay' });
        if (!event) continue;
        const current = await getReplaySession();
        if (current?.userId !== session.userId || current.token !== session.token) break;
        await applyReplay(event, session.userId, ledger);
      }
    } finally {
      await reportResults(session, ledger);
    }
  });
}

export function replayLiveMCPWrite(rawEvent: unknown, streamToken: string): Promise<void> {
  const event = parseReplay(rawEvent);
  if (!event) return Promise.resolve();

  return enqueue(async () => {
    const session = await getReplaySession();
    if (!session || session.token !== streamToken) return;
    const ledger = await loadLedger();
    await applyReplay(event, session.userId, ledger);
    await reportResults(session, ledger);
  });
}
