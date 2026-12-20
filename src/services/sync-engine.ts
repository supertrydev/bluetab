/**
 * @module services/sync-engine
 *
 * WHY: Orchestrate all sync operations in a single service.
 *      Provides a clean API for sync setup, push, pull, and state management.
 *
 * WHAT: Main sync orchestrator that:
 *       - Manages sync state and configuration
 *       - Coordinates delta tracking and application
 *       - Handles outbound queue for offline support
 *       - Provides manual push/pull for Phase 1 testing
 *       - Integrates with auth for token management
 *
 * HOW: Listens to delta-tracker for outbound changes.
 *      Uses sync-crypto for encryption/decryption.
 *      Uses delta-applier for incoming changes.
 *      Persists state in chrome.storage.local.
 *
 * NOT: Does not handle UI - that's the React components' job.
 */

import { Storage } from '@/utils/storage'
import { trackUpdateWork } from '@/utils/update-work'
import { SyncTransport } from './sync-transport'
import { SyncRealtime } from './sync-realtime'
import { AuthService } from './auth-service'
import * as AuthState from '@/utils/auth-state'
import {
  onDeltasGenerated,
  processStorageChange,
  encryptGeneratedDeltas,
  isArrayKey,
  isObjectKey,
  type GeneratedDelta,
} from './delta-tracker'
import {
  deriveSyncKey,
  hasCachedKey,
  clearCachedKey,
  generateSalt,
  initializeEncryption,
  encryptSnapshot,
  decryptSnapshot,
  decryptDelta,
  autoRestoreKeyFromSession,
  clearAllSyncSession,
} from './sync-crypto'
import { applyDeltas, applySnapshot, setLocalDeviceId, getLocalDeviceId, resolvePendingStars } from './delta-applier'
import {
  PENDING_SYNC_STARS_KEY, SKIPPED_SYNC_ARCHIVES_KEY, isProjectedKey, ownWriteSequence, readSyncValue, snapshotEntities,
  type ProjectedEntity, type ProjectedWriteSequences,
} from './sync-projection'
import {
  SYNCABLE_KEYS,
  PROJECTED_SYNC_KEYS,
  isLegacySyncDevice,
  type SyncStatus,
  type SyncEngineState,
  type SyncEngineOptions,
  type OutboundQueueEntry,
  type OutboundQueue,
  type OutboundDelta,
  type LocalDeviceInfo,
  type SyncSetupRequest,
  type SyncSetupResponse,
  type SyncPushRequest,
  type SyncPushResponse,
  type SyncPullResponse,
  type SyncableKey,
  type ProjectedSyncKey,
  type SyncSnapshotResponse,
  type SyncSnapshotUploadRequest,
  type SyncDevice,
  type ArrayDeltaPayload,
  type ObjectDeltaPayload,
} from '@/types/sync'
import { pushAutoSyncDeltas } from './integration-service'
import { getDefaultDeviceName } from '../utils/device-name'

// ============================================================================
// Auto-Setup Response Type
// ============================================================================

interface AutoSetupResponse {
  success: boolean
  keySalt?: string
  currentSeq?: number
  isNewUser?: boolean
  isNewDevice?: boolean
  devices?: SyncDevice[]
  deviceLimit?: number
  deviceCount?: number
  canAddDevice?: boolean
  hasCloudSyncData?: boolean
  code?: 'sync_device_limit_reached'
  error?: string
}

// ============================================================================
// Constants
// ============================================================================

const STORAGE_KEYS = {
  DEVICE_INFO: 'syncDeviceInfo',
  OUTBOUND_QUEUE: 'syncOutboundQueue',
  LAST_SEQ: 'syncLastSeq',
  PROJECTED_BASELINE: 'syncProjectedBaseline',
  PROJECTED_BASELINE_PENDING: 'syncProjectedBaselinePending',
  SNAPSHOT_SEQUENCES: 'syncSnapshotSequences',
  PROJECTED_WRITE_SEQUENCES: 'syncProjectedWriteSequences',
  STATE: 'syncState',
  PENDING_DEVICE_ID: 'syncPendingDeviceId',
  DEFERRED_PLAINTEXT_DELTAS: 'syncDeferredPlaintextDeltas',
} as const

const DEFAULT_OPTIONS: SyncEngineOptions = {
  apiBaseUrl: 'https://supertry.net',
  pollIntervalMinutes: 1,
  maxDeltaAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  batchSize: 50,
  debounceMs: 500,
}

const SYNC_PUSH_BATCH_SIZE = 100
const SYNC_REQUEST_BYTES = 8_000_000
const requestEncoder = new TextEncoder()

function requestBatch<T>(
  entries: T[], deviceId: string, field: string, payload: (entry: T) => unknown, limit = Infinity,
): T[] {
  let bytes = requestEncoder.encode(JSON.stringify({ deviceId, [field]: [] })).length
  let count = 0
  for (const entry of entries) {
    const entryBytes = requestEncoder.encode(JSON.stringify(payload(entry))).length
    if (count > 0 && (count >= limit || bytes + 1 + entryBytes > SYNC_REQUEST_BYTES)) break
    bytes += entryBytes + Number(count > 0)
    count++
  }
  return entries.slice(0, count)
}

interface ProjectedBaseline {
  deviceId: string
  throughSeq: number
}

async function getProjectedBaseline(deviceId: string): Promise<ProjectedBaseline | undefined> {
  const baseline = await Storage.get<ProjectedBaseline>(STORAGE_KEYS.PROJECTED_BASELINE)
  return baseline?.deviceId === deviceId ? baseline : undefined
}

type SnapshotSequences = Partial<Record<SyncableKey, number>>
const getSnapshotSequences = async (): Promise<SnapshotSequences> =>
  await Storage.get<SnapshotSequences>(STORAGE_KEYS.SNAPSHOT_SEQUENCES) ?? {}

const legacySyncKeys = SYNCABLE_KEYS.filter(key => !isProjectedKey(key))

// ============================================================================
// State
// ============================================================================

let options: SyncEngineOptions = DEFAULT_OPTIONS
let isInitialized = false
let currentStatus: SyncStatus = 'disconnected'
let lastErrorMessage: string | null = null
let pendingDeltas: GeneratedDelta[] = []
export function hasPendingSyncDeltas(): boolean {
  return pendingDeltas.length > 0
}
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let unsubscribeDeltas: (() => void) | null = null

// A pull must see acknowledgements for earlier local pushes before applying remote deltas.
let syncOperation: Promise<unknown> = Promise.resolve()
function withSyncOperation<T>(run: () => Promise<T>): Promise<T> {
  const next = syncOperation.catch(() => {}).then(run)
  syncOperation = next
  return trackUpdateWork(() => next)
}

/** When true, sync operations are paused until the user re-authenticates */
let authSuspended = false
let pullInProgress: Promise<{ success: boolean; applied: number; error?: string }> | null = null

/** When true, sync is paused (no delta generation, no push/pull, no SSE) */
let syncPaused = false

/**
 * Async mutex for outbound queue access.
 * Serialises all read-modify-write operations on the queue so concurrent
 * processPendingDeltas / pushInternal / flushOutboundQueue never clobber
 * each other's writes to chrome.storage.local.
 */
let _queueMutex: Promise<void> = Promise.resolve()

async function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = _queueMutex
  let release!: () => void
  _queueMutex = new Promise<void>((r) => {
    release = r
  })
  await prev
  try {
    return await fn()
  } finally {
    release()
  }
}

function isDeviceRegistrationError(status: number, error?: string): boolean {
  return status === 403 && typeof error === 'string' && error.includes('Device not registered')
}

async function markRestoreRequired(
  message = 'Enter your sync password on this device to resume sync.'
): Promise<void> {
  const deviceInfo = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
  if (!deviceInfo) {
    return
  }

  await updateState({
    status: 'restore-required',
    lastError: message,
  })
}

async function handleDeviceRegistrationError(): Promise<string> {
  const message = 'This device is no longer registered for sync. Connect it again from Sync settings.'
  console.warn(`[SyncEngine] ${message}`)
  await clearLocalSyncRegistration()
  return message
}

interface IdentifiableBaselineEntity {
  id: string
  [key: string]: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIdentifiableBaselineEntity(value: unknown): value is IdentifiableBaselineEntity {
  return isRecord(value) && typeof value.id === 'string' && value.id.length > 0
}

function generateBaselineDeltasForKey(
  storageKey: SyncableKey,
  data: unknown,
  timestamp: number
): GeneratedDelta[] {
  if (data === null || data === undefined) return []

  if (isArrayKey(storageKey)) {
    if (!Array.isArray(data)) return []

    return data
      .filter(isIdentifiableBaselineEntity)
      .map((item) => ({
        storageKey,
        entityId: item.id,
        entityOp: 'add',
        payload: {
          entityId: item.id,
          entityOp: 'add',
          data: item,
        } as ArrayDeltaPayload,
        clientTimestamp: timestamp,
      }))
  }

  if (isObjectKey(storageKey) && isRecord(data) && Object.keys(data).length > 0) {
    return [{
      storageKey,
      payload: {
        data,
      } as ObjectDeltaPayload,
      clientTimestamp: timestamp,
    }]
  }

  return []
}

async function queueBaselineStateDeltas(reason: string): Promise<{
  success: boolean
  queued: number
  pushed: number
  error?: string
}> {
  if (!isReady()) {
    return { success: false, queued: 0, pushed: 0, error: 'Sync key not available.' }
  }

  const generated = await readBaselineDeltas(legacySyncKeys)
  await enqueueGeneratedDeltas(generated)

  console.log(`[SyncEngine] Queued ${generated.length} baseline delta(s) (${reason})`)
  const pushResult = await push()

  return {
    success: pushResult.success,
    queued: generated.length,
    pushed: pushResult.pushed,
    error: pushResult.error,
  }
}

async function readBaselineDeltas(keys: readonly SyncableKey[]): Promise<GeneratedDelta[]> {
  const timestamp = Date.now()
  const generated: GeneratedDelta[] = []
  for (const key of keys) {
    generated.push(...generateBaselineDeltasForKey(key, await readSyncValue(key), timestamp))
  }
  return generated
}

/**
 * Old clients may have advanced past these deltas without applying them.
 * Replay from the snapshot checkpoints into memory before merging so stale
 * snapshot entries deleted by later deltas never become baseline adds.
 */
async function prepareProjectedBaseline(deviceId: string, token: string): Promise<ProjectedBaseline> {
  const snapshots = await downloadSnapshotsForVerification([...PROJECTED_SYNC_KEYS])
  if (!snapshots) throw new Error('Could not read Cloud Sync snapshots for the upgrade.')
  const states = new Map<ProjectedSyncKey, { seq: number; entities: Map<string, ProjectedEntity> }>(
    PROJECTED_SYNC_KEYS.map(key => [key, { seq: 0, entities: new Map() }]),
  )
  for (const snapshot of snapshots) {
    if (!isProjectedKey(snapshot.storageKey)) continue
    const data = await decryptSnapshot(snapshot.encryptedData, snapshot.dataIv)
    states.set(snapshot.storageKey, {
      seq: snapshot.seq, entities: new Map(snapshotEntities(data).map(entity => [entity.id, entity])),
    })
  }

  let since = Math.min(...[...states.values()].map(state => state.seq))
  let throughSeq = since
  for (;;) {
    if (syncPaused || !isOnlineState || !isReady()) throw new Error('Cloud Sync upgrade interrupted.')
    const { response, data } = await fetchPullPage(deviceId, token, since, SYNC_PUSH_BATCH_SIZE)
    if (!response.ok || !data.success) throw new Error('Could not read Cloud Sync changes for the upgrade.')
    const deltas = data.deltas ?? []
    for (const delta of deltas) {
      if (!isProjectedKey(delta.storageKey)) continue
      const state = states.get(delta.storageKey)!
      if (delta.seq <= state.seq) continue
      const payload = await decryptDelta(delta.encryptedPayload, delta.payloadIv) as ArrayDeltaPayload
      if (payload.entityOp === 'delete') {
        state.entities.delete(payload.entityId)
        if (delta.storageKey === 'rssFeeds') {
          const stars = states.get('rssStarred')!
          if (delta.seq > stars.seq) {
            for (const [id, star] of stars.entities) {
              if (star.feedUrl === payload.entityId) stars.entities.delete(id)
            }
          }
        }
      } else if (isIdentifiableBaselineEntity(payload.data) && payload.data.id === payload.entityId) {
        const previous = state.entities.get(payload.entityId)
        if (delta.storageKey === 'archivedGroups' && typeof previous?.modified === 'number'
          && typeof payload.data.modified === 'number' && previous.modified > payload.data.modified) continue
        state.entities.set(payload.entityId, payload.data)
      }
    }
    since = deltas[deltas.length - 1]?.seq ?? since
    throughSeq = Math.max(since, data.currentSeq ?? 0)
    if (!data.hasMore) break
    if (!deltas.length) throw new Error('Could not finish reading Cloud Sync changes for the upgrade.')
  }

  if (syncPaused || !isOnlineState || !isReady()) throw new Error('Cloud Sync upgrade interrupted.')
  for (const [key, state] of states) {
    if (state.entities.size) await applySnapshot(key, [...state.entities.values()], true, true)
  }
  await enqueueGeneratedDeltas(await readBaselineDeltas(PROJECTED_SYNC_KEYS))
  return { deviceId, throughSeq }
}

/**
 * Changes wait here while sync is locked, and for everyone who never sets it up. Keep only the
 * last state of each item: the list was rewritten on every save and grew with every edit.
 */
export function compactDeferredDeltas(deltas: GeneratedDelta[]): GeneratedDelta[] {
  const latest = new Map<string, GeneratedDelta>()
  for (const delta of deltas) {
    const id = JSON.stringify([delta.storageKey, delta.entityId ?? null])
    const previous = latest.get(id)
    // Settings deltas carry only the changed fields, so fold them together.
    const next = previous && delta.entityId === undefined
      ? { ...delta, payload: { data: {
          ...(previous.payload as ObjectDeltaPayload).data, ...(delta.payload as ObjectDeltaPayload).data,
        } } as ObjectDeltaPayload }
      : delta
    latest.delete(id)
    latest.set(id, next)
  }
  return [...latest.values()]
}

async function stashGeneratedDeltasForLater(deltas: GeneratedDelta[]): Promise<void> {
  if (deltas.length === 0) return

  await Storage.atomicUpdate<GeneratedDelta[]>(
    STORAGE_KEYS.DEFERRED_PLAINTEXT_DELTAS,
    (current) => compactDeferredDeltas([...(current || []), ...deltas]),
    []
  )
}

async function getDeferredGeneratedDeltas(): Promise<GeneratedDelta[]> {
  return (await Storage.get<GeneratedDelta[]>(STORAGE_KEYS.DEFERRED_PLAINTEXT_DELTAS)) || []
}

async function clearDeferredGeneratedDeltas(): Promise<void> {
  await Storage.remove(STORAGE_KEYS.DEFERRED_PLAINTEXT_DELTAS)
}

async function enqueueGeneratedDeltas(deltas: GeneratedDelta[]): Promise<void> {
  if (deltas.length === 0) return

  const encrypted = await encryptGeneratedDeltas(deltas)
  const entries: OutboundQueueEntry[] = encrypted.map((delta) => ({
    id: generateId(),
    delta,
    createdAt: Date.now(),
    retryCount: 0,
  }))

  await withQueueLock(async () => {
    const queue = (await Storage.get<OutboundQueue>(STORAGE_KEYS.OUTBOUND_QUEUE)) || {
      entries: [],
      lastProcessedAt: 0,
    }
    queue.entries.push(...entries)
    await Storage.set(STORAGE_KEYS.OUTBOUND_QUEUE, queue)
  })
}

async function processDeferredGeneratedDeltas(): Promise<{ replayed: number; error?: string }> {
  const deferred = await getDeferredGeneratedDeltas()
  if (deferred.length === 0) {
    return { replayed: 0 }
  }

  if (!isReady()) {
    await markRestoreRequired()
    return { replayed: 0, error: 'Sync key not available.' }
  }

  try {
    await enqueueGeneratedDeltas(deferred)
    await clearDeferredGeneratedDeltas()
    console.log(`[SyncEngine] Re-queued ${deferred.length} deferred plaintext delta(s) after key restore`)
    return { replayed: deferred.length }
  } catch (error) {
    return {
      replayed: 0,
      error: error instanceof Error ? error.message : 'Failed to re-queue deferred sync changes.',
    }
  }
}

/**
 * Handle a 401/auth error from the server.
 * Always attempts a force-refresh regardless of local token expiry.
 * Only suspends sync if the session is truly invalid (refresh endpoint returns 401).
 * Transient errors (5xx, network) do NOT suspend — sync will retry on next cycle.
 * Returns true if token was refreshed successfully and the caller should retry.
 */
async function handleAuthError(): Promise<boolean> {
  if (authSuspended) return false

  console.log('[SyncEngine] Auth error, attempting force token refresh...')
  try {
    const result = await AuthService.forceRefreshToken()
    if (result.success) {
      console.log('[SyncEngine] Token force-refreshed, retrying')
      return true
    }
    if (!result.sessionInvalid) {
      // Transient server/network error — do not suspend, let next sync cycle retry
      console.warn('[SyncEngine] Token refresh failed (transient error), will retry later')
      return false
    }
  } catch {
    // Network error — transient, do not suspend
    console.warn('[SyncEngine] Token refresh threw (transient), will retry later')
    return false
  }

  // Session is definitively invalid (refresh endpoint returned 401)
  console.warn('[SyncEngine] Session invalid, suspending sync until re-login')
  authSuspended = true
  await updateState({ status: 'disconnected' })
  SyncRealtime.shutdownRealtime()
  return false
}

/**
 * Clear auth suspension so sync can resume.
 * Call this after a successful login or token refresh from outside the engine.
 */
export function clearAuthSuspension(): void {
  if (authSuspended) {
    authSuspended = false
    console.log('[SyncEngine] Auth suspension cleared')
  }
}

// ============================================================================
// Initialization
// ============================================================================

/**
 * Initialize the sync engine.
 * Must be called before any other sync operations.
 *
 * @param opts - Sync engine options (optional, uses defaults)
 */
export async function initialize(opts?: Partial<SyncEngineOptions>): Promise<void> {
  if (isInitialized) return

  options = { ...DEFAULT_OPTIONS, ...opts }

  // Register listeners before async restore work so cold-start writes are
  // captured and deferred instead of disappearing in the startup window.
  unsubscribeDeltas = onDeltasGenerated(handleGeneratedDeltas)
  if (typeof chrome !== 'undefined' && chrome.storage) {
    chrome.storage.onChanged.addListener(processStorageChange)
  }

  let deviceInfo: LocalDeviceInfo | null = null
  let restoreRequired = false

  try {
    // Load device info if exists
    deviceInfo = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
    if (deviceInfo) {
      setLocalDeviceId(deviceInfo.deviceId)
      if (isLegacySyncDevice(deviceInfo)) {
        clearCachedKey()
        restoreRequired = true
      } else {
        const iterations = deviceInfo.iterations || 600000
        initializeEncryption({ keySalt: deviceInfo.keySalt, iterations, keySource: 'user-password' })
        restoreRequired = !(await autoRestoreKeyFromSession(deviceInfo.keySalt, iterations))
      }
    }

    // Initialize real-time sync (SSE + polling; polling only once sync is set up)
    SyncRealtime.initializeRealtime({
      onDeltaAvailable: handleDeltaAvailable,
      onConnectionChange: handleConnectionChange,
    }, { polling: Boolean(deviceInfo) })

    // Set device ID for transport
    if (deviceInfo) {
      SyncTransport.setDeviceId(deviceInfo.deviceId)
    }

    // Initialize connectivity listeners
    initializeConnectivityListeners()

    isInitialized = true
  } catch (error) {
    if (unsubscribeDeltas) {
      unsubscribeDeltas()
      unsubscribeDeltas = null
    }
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.onChanged.removeListener(processStorageChange)
    }
    throw error
  }

  // Check if sync was paused by the user
  const wasPaused = await Storage.get<boolean>('syncPaused')
  if (wasPaused) {
    syncPaused = true
    // Undo the listeners we just registered — keep engine "initialized" but dormant
    if (unsubscribeDeltas) {
      unsubscribeDeltas()
      unsubscribeDeltas = null
    }
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.onChanged.removeListener(processStorageChange)
    }
    SyncRealtime.shutdownRealtime()
    await updateState({ status: 'disconnected' })
    console.log('[SyncEngine] Sync is paused by user, skipping auto-connect')
    return
  }

  if (restoreRequired) console.warn('[SyncEngine] Sync password restore required for this device')
  await updateState(
    restoreRequired
      ? {
        status: 'restore-required',
        lastError: 'Enter your sync password on this device to resume sync.',
      }
      : { status: isOnlineState ? 'disconnected' : 'offline' }
  )

  // If no device info exists, wait for the user to create a sync password.
  if (!deviceInfo) {
    const token = await AuthState.getAccessToken()
    if (token) {
      const authState = await AuthState.getAuthState()
      if (authState.isPro) {
        console.log('[SyncEngine] No sync device info; waiting for password-based setup')
      }
    }
  } else if (isReady() && isOnlineState) {
    // Device already set up and key ready - do bilateral sync
    console.log('[SyncEngine] Doing initial bilateral sync')
    handleOnline(true).catch((error) => {
      console.error('[SyncEngine] Initial sync error:', error)
    })
  }
}

/**
 * Shutdown the sync engine.
 * Call this on extension unload or when disabling sync.
 */
export async function shutdown(): Promise<void> {
  if (!isInitialized) return

  // Shutdown real-time sync
  SyncRealtime.shutdownRealtime()

  // Unsubscribe from deltas
  if (unsubscribeDeltas) {
    unsubscribeDeltas()
    unsubscribeDeltas = null
  }

  // Remove storage listener
  if (typeof chrome !== 'undefined' && chrome.storage) {
    chrome.storage.onChanged.removeListener(processStorageChange)
  }

  // Clear debounce timer
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }

  clearCachedKey()
  isInitialized = false
  currentStatus = 'disconnected'
}

/**
 * Pause sync without destroying the engine.
 * Stops delta generation, push/pull, and SSE but keeps the key cached.
 */
export async function pause(): Promise<void> {
  syncPaused = true
  await Storage.set('syncPaused', true)

  // Stop listening for storage changes
  if (unsubscribeDeltas) {
    unsubscribeDeltas()
    unsubscribeDeltas = null
  }
  if (typeof chrome !== 'undefined' && chrome.storage) {
    chrome.storage.onChanged.removeListener(processStorageChange)
  }

  // Stop real-time sync
  SyncRealtime.shutdownRealtime()

  // Clear pending deltas and debounce
  pendingDeltas = []
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }

  await updateState({ status: 'disconnected' })
  console.log('[SyncEngine] Sync paused by user')
}

/**
 * Resume sync after a pause.
 * Re-registers listeners, reconnects SSE, and does a bilateral sync.
 */
export async function resume(): Promise<void> {
  syncPaused = false
  await Storage.set('syncPaused', false)

  if (!isInitialized) {
    await initialize()
    return
  }

  // Re-subscribe to delta generation
  unsubscribeDeltas = onDeltasGenerated(handleGeneratedDeltas)

  // Re-register storage change listener
  if (typeof chrome !== 'undefined' && chrome.storage) {
    chrome.storage.onChanged.addListener(processStorageChange)
  }

  // Re-initialize real-time sync
  SyncRealtime.initializeRealtime({
    onDeltaAvailable: handleDeltaAvailable,
    onConnectionChange: handleConnectionChange,
  }, { polling: await isSetup() })

  console.log('[SyncEngine] Sync resumed by user')

  // Do bilateral sync to catch up
  if (isReady() && isOnlineState) {
    await handleOnline(true).catch((err) => {
      console.error('[SyncEngine] Resume sync error:', err)
    })
  }
}

/**
 * Check if sync is paused by the user.
 */
export function isPaused(): boolean {
  return syncPaused
}

// ============================================================================
// Real-time Event Handlers
// ============================================================================

/**
 * Handle delta_available event from SSE.
 * Triggers a pull to get new changes.
 */
async function handleDeltaAvailable(): Promise<void> {
  if (!isReady()) return

  console.log('[SyncEngine] Delta available, pulling...')
  await pull()
}

/**
 * Handle connection state changes.
 */
function handleConnectionChange(connected: boolean): void {
  if (connected) {
    if (!isReady()) {
      return
    }
    updateState({ status: 'connected' })
  } else if (currentStatus === 'connected') {
    updateState({ status: 'disconnected' })
  }
}

/**
 * Notify that UI is active (enables SSE).
 * Also triggers bilateral sync to ensure UI shows latest data.
 */
export async function notifyUIActive(): Promise<void> {
  SyncRealtime.onUIActive()

  // Bilateral sync when UI becomes active
  if (isReady() && isOnlineState) {
    handleOnline(true).catch((error) => {
      console.error('[SyncEngine] UI active sync error:', error)
    })
  }
}

/**
 * Notify that UI is inactive (disables SSE).
 */
export function notifyUIInactive(): void {
  SyncRealtime.onUIInactive()
}

// ============================================================================
// Setup
// ============================================================================

/**
 * Set up sync for this device.
 * Call this when the user enables sync for the first time.
 *
 * @param password - User's sync password
 * @param deviceName - Human-readable device name
 * @returns Setup result
 */
export async function setupSync(
  password: string,
  deviceName?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await updateState({ status: 'connecting' })

    // Get auth token
    const token = await AuthState.getAccessToken()
    if (!token) {
      return { success: false, error: 'Not authenticated. Please login first.' }
    }

    // Generate device ID and salt
    const deviceId = generateDeviceId()
    const keySalt = generateSalt()

    // Derive the sync key
    const keyDerived = await deriveSyncKey(password, keySalt)
    if (!keyDerived) {
      return { success: false, error: 'Failed to derive encryption key.' }
    }

    // Register device with server
    const request: SyncSetupRequest = {
      deviceId,
      deviceName: deviceName || getDefaultDeviceName(),
      keySalt,
    }

    const response = await fetch(`${options.apiBaseUrl}/api/sync/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(request),
    })

    const data: SyncSetupResponse = await response.json()

    if (!response.ok || !data.success) {
      return { success: false, error: data.error || 'Setup failed.' }
    }

    // Save device info locally
    const deviceInfo: LocalDeviceInfo = {
      deviceId,
      deviceName: deviceName || getDefaultDeviceName(),
      keySalt,
      lastSeq: data.currentSeq || 0,
      setupAt: Date.now(),
      keySource: 'user-password',
      iterations: 600000,
    }

    await Storage.set(STORAGE_KEYS.DEVICE_INFO, deviceInfo)
    await Storage.set(STORAGE_KEYS.LAST_SEQ, data.currentSeq || 0)

    setLocalDeviceId(deviceId)
    await updateState({ status: 'connected' })
    if (!syncPaused) SyncRealtime.ensurePollingAlarm()

    return { success: true }
  } catch (error) {
    console.error('[SyncEngine] Setup failed:', error)
    await updateState({ status: 'error' })
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Setup failed.',
    }
  }
}

/**
 * Restore sync on an existing device.
 * Call this when the user opens the extension after previous setup.
 *
 * @param password - User's sync password
 * @returns Restore result
 * @deprecated Use autoSetup for automatic sync instead
 */
export async function restoreSync(
  password: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const deviceInfo = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
    if (!deviceInfo) {
      return { success: false, error: 'No sync setup found. Please set up sync first.' }
    }

    if (isLegacySyncDevice(deviceInfo)) {
      return { success: false, error: 'Disconnect this legacy sync device and start fresh from Sync settings.' }
    }

    // Derive key with stored salt
    const keyDerived = await deriveSyncKey(password, deviceInfo.keySalt, deviceInfo.iterations || 600000)
    if (!keyDerived) {
      return { success: false, error: 'Invalid password.' }
    }

    setLocalDeviceId(deviceInfo.deviceId)
    SyncTransport.setDeviceId(deviceInfo.deviceId)
    await updateState({ status: 'connected', lastError: null })
    if (!syncPaused) SyncRealtime.ensurePollingAlarm()
    if (isOnlineState) {
      await handleOnline(true)
    }

    return { success: true }
  } catch (error) {
    console.error('[SyncEngine] Restore failed:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Restore failed.',
    }
  }
}

/**
 * Automatically set up sync after the user supplies a sync password.
 * Call this after successful authentication.
 *
 * @param deviceName - Optional human-readable device name
 * @param password - Required sync password. Passwordless setup is not E2EE.
 * @returns Setup result with device list
 */
export async function autoSetup(
  deviceName?: string,
  password?: string,
  resetCloudData = false
): Promise<{
  success: boolean
  devices?: SyncDevice[]
  deviceLimit?: number
  deviceCount?: number
  canAddDevice?: boolean
  hasCloudSyncData?: boolean
  code?: 'sync_device_limit_reached'
  error?: string
}> {
  try {
    if (!password) {
      return {
        success: false,
        error: 'Sync password required for end-to-end encrypted setup.',
      }
    }

    const existingDeviceInfo = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
    if (existingDeviceInfo && isLegacySyncDevice(existingDeviceInfo)) {
      return { success: false, error: 'Disconnect this legacy sync device and start fresh from Sync settings.' }
    }

    // Clear auth suspension on fresh setup attempt (user re-authenticated)
    authSuspended = false
    await updateState({ status: 'connecting' })

    // Get auth token
    const token = await AuthState.getAccessToken()
    if (!token) {
      await updateState({ status: 'disconnected' })
      return { success: false, error: 'Not authenticated. Please login first.' }
    }

    // Check if we already have a device ID, otherwise generate one.
    // Also check pending ID from an interrupted previous setup to avoid
    // creating a new device on every service worker restart.
    const hadExistingLocalDeviceInfo = Boolean(existingDeviceInfo)
    const previousLastSeq = (await Storage.get<number>(STORAGE_KEYS.LAST_SEQ)) || 0
    const pendingDeviceId = await Storage.get<string>(STORAGE_KEYS.PENDING_DEVICE_ID)
    const deviceId = existingDeviceInfo?.deviceId || pendingDeviceId || generateDeviceId()

    // Persist deviceId early so a SW restart mid-setup reuses the same ID
    if (!existingDeviceInfo) {
      await Storage.set(STORAGE_KEYS.PENDING_DEVICE_ID, deviceId)
    }

    // Call auto-setup endpoint
    const response = await fetch(`${options.apiBaseUrl}/api/sync/auto-setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        deviceId,
        deviceName: deviceName || getDefaultDeviceName(),
        resetCloudData,
      }),
    })

    const data: AutoSetupResponse = await response.json()

    if (!response.ok || !data.success) {
      if (response.status === 401) {
        await handleAuthError()
      }
      await updateState({ status: 'error' })
      return {
        success: false,
        error: data.error || 'Auto-setup failed.',
        code: data.code,
        devices: data.devices,
        deviceLimit: data.deviceLimit,
        deviceCount: data.deviceCount,
        canAddDevice: data.canAddDevice,
        hasCloudSyncData: data.hasCloudSyncData,
      }
    }

    const keyDerived = await deriveSyncKey(password, data.keySalt!, 600000)
    if (!keyDerived) {
      await updateState({ status: 'error' })
      return { success: false, error: 'Failed to derive encryption key.' }
    }

    if (resetCloudData) {
      await withQueueLock(async () => {
        await Storage.remove(STORAGE_KEYS.OUTBOUND_QUEUE)
      })
      await Storage.remove(STORAGE_KEYS.PROJECTED_BASELINE)
      await Storage.remove(STORAGE_KEYS.PROJECTED_BASELINE_PENDING)
      await Storage.remove(STORAGE_KEYS.SNAPSHOT_SEQUENCES)
      await Storage.remove(STORAGE_KEYS.PROJECTED_WRITE_SEQUENCES)
      await Storage.remove(PENDING_SYNC_STARS_KEY)
      await Storage.remove(SKIPPED_SYNC_ARCHIVES_KEY)
    }

    const shouldRestoreRemoteSnapshots = !data.isNewUser && data.isNewDevice && !hadExistingLocalDeviceInfo
    const shouldSeedBaseline = Boolean(
      data.isNewUser || resetCloudData || (hadExistingLocalDeviceInfo && data.isNewDevice)
    )
    let restoredRemoteSnapshotCount = 0
    let restoredSnapshotLastSeq = 0

    // If this is a genuinely new browser joining an existing account, verify
    // the password by decrypting snapshots before marking it as connected.
    // If a local device is merely re-registering after its server record was
    // removed, preserve local data and seed it as the baseline instead.
    if (shouldRestoreRemoteSnapshots) {
      console.log('[SyncEngine] New device, downloading snapshots...')
      const downloadResult = await downloadSnapshots(undefined, deviceId, true)
      if (!downloadResult.success) {
        await releaseServerDeviceRegistration(deviceId, token)
        await Storage.remove(STORAGE_KEYS.PENDING_DEVICE_ID)
        clearCachedKey()
        await updateState({ status: 'error' })
        return {
          success: false,
          error: downloadResult.error || 'Unable to decrypt sync data. Check your sync password.',
          devices: data.devices,
          deviceLimit: data.deviceLimit,
          deviceCount: data.deviceCount,
          canAddDevice: data.canAddDevice,
          hasCloudSyncData: data.hasCloudSyncData,
        }
      }
      restoredRemoteSnapshotCount = downloadResult.restored
      restoredSnapshotLastSeq = (await Storage.get<number>(STORAGE_KEYS.LAST_SEQ)) || 0
    }

    const initialLastSeq =
      shouldRestoreRemoteSnapshots
        ? (restoredRemoteSnapshotCount === 0 ? 0 : restoredSnapshotLastSeq)
        : (!resetCloudData && hadExistingLocalDeviceInfo
            ? previousLastSeq
            : (data.currentSeq || 0))

    // Save device info locally
    const deviceInfo: LocalDeviceInfo = {
      deviceId,
      deviceName: deviceName || getDefaultDeviceName(),
      keySalt: data.keySalt!,
      lastSeq: initialLastSeq,
      setupAt: Date.now(),
      keySource: 'user-password',
      iterations: 600000,
    }

    await Storage.set(STORAGE_KEYS.DEVICE_INFO, deviceInfo)
    await Storage.set(STORAGE_KEYS.LAST_SEQ, initialLastSeq)
    await Storage.remove(STORAGE_KEYS.PENDING_DEVICE_ID)

    setLocalDeviceId(deviceId)
    SyncTransport.setDeviceId(deviceId)

    // Initialize encryption config
    initializeEncryption({
      keySalt: data.keySalt!,
      iterations: 600000,
      keySource: 'user-password',
    })

    await updateState({ status: 'connected', lastError: null })

    if (shouldSeedBaseline) {
      const baselineResult = await queueBaselineStateDeltas(
        hadExistingLocalDeviceInfo && data.isNewDevice ? 'local-device-reregistered' : 'fresh-sync'
      )

      if (!baselineResult.success) {
        console.warn('[SyncEngine] Baseline seed push failed:', baselineResult.error)
      }
    }

    if (!data.isNewUser) {
      const postSetupPullResult = await pull()
      if (!postSetupPullResult.success) {
        console.warn('[SyncEngine] Post-setup pull failed:', postSetupPullResult.error)
      }
    }

    console.log('[SyncEngine] Auto-setup complete', {
      isNewUser: data.isNewUser,
      isNewDevice: data.isNewDevice,
      deviceCount: data.devices?.length,
    })

    return {
      success: true,
      devices: data.devices,
      deviceLimit: data.deviceLimit,
      deviceCount: data.deviceCount,
      canAddDevice: data.canAddDevice,
      hasCloudSyncData: data.hasCloudSyncData,
    }
  } catch (error) {
    console.error('[SyncEngine] Auto-setup failed:', error)
    await updateState({ status: 'error' })
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Auto-setup failed.',
    }
  }
}

/**
 * Get the list of devices for the current user.
 * Requires authentication.
 */
export async function getDevices(_authRetried = false): Promise<{
  success: boolean
  devices?: SyncDevice[]
  deviceLimit?: number
  deviceCount?: number
  canAddDevice?: boolean
  hasCloudSyncData?: boolean
  error?: string
}> {
  if (authSuspended) {
    return { success: false, error: 'Auth suspended. Please re-login.' }
  }
  try {
    const localDevice = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
    const token = await AuthState.getAccessToken()
    if (!token) {
      return { success: false, error: 'Not authenticated.' }
    }

    const response = await fetch(`${options.apiBaseUrl}/api/sync/auto-setup`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })

    const data: AutoSetupResponse = await response.json()

    if (!response.ok || !data.success) {
      if (response.status === 401 && !_authRetried) {
        const retryable = await handleAuthError()
        if (retryable) return getDevices(true)
        return { success: false, error: 'Session expired. Please re-login.' }
      }
      return { success: false, error: data.error || 'Failed to get devices.' }
    }

    // The record belongs to the account that was signed in before, or was removed elsewhere.
    // No sync password can revive it, so offer a normal setup instead.
    if (localDevice && data.devices && currentStatus !== 'connecting' &&
        !data.devices.some(device => device.deviceId === localDevice.deviceId)) {
      await clearLocalSyncRegistration()
    }

    return {
      success: true,
      devices: data.devices,
      deviceLimit: data.deviceLimit,
      deviceCount: data.deviceCount,
      canAddDevice: data.canAddDevice,
      hasCloudSyncData: data.hasCloudSyncData,
    }
  } catch (error) {
    console.error('[SyncEngine] Get devices failed:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get devices.',
    }
  }
}

async function releaseServerDeviceRegistration(deviceId: string, token: string): Promise<void> {
  try {
    const response = await fetch(`${options.apiBaseUrl}/api/sync/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })
    if (!response.ok) {
      console.warn(`[SyncEngine] Failed to release server device registration: ${response.status}`)
    }
  } catch (error) {
    console.warn('[SyncEngine] Failed to release server device registration:', error)
  }
}

async function clearLocalSyncRegistration(): Promise<void> {
  SyncRealtime.shutdownRealtime()

  if (unsubscribeDeltas) {
    unsubscribeDeltas()
    unsubscribeDeltas = null
  }

  if (typeof chrome !== 'undefined' && chrome.storage) {
    chrome.storage.onChanged.removeListener(processStorageChange)
  }

  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }

  pendingDeltas = []
  syncPaused = false
  isInitialized = false
  lastSyncAtTimestamp = null

  await clearAllSyncSession()
  clearCachedKey()
  await Storage.remove(STORAGE_KEYS.DEVICE_INFO)
  await Storage.remove(STORAGE_KEYS.LAST_SEQ)
  await Storage.remove(STORAGE_KEYS.PROJECTED_BASELINE)
  await Storage.remove(STORAGE_KEYS.PROJECTED_BASELINE_PENDING)
  await Storage.remove(STORAGE_KEYS.SNAPSHOT_SEQUENCES)
  await Storage.remove(STORAGE_KEYS.PROJECTED_WRITE_SEQUENCES)
  await Storage.remove(PENDING_SYNC_STARS_KEY)
  await Storage.remove(STORAGE_KEYS.PENDING_DEVICE_ID)
  await Storage.remove(STORAGE_KEYS.OUTBOUND_QUEUE)
  await Storage.remove(STORAGE_KEYS.DEFERRED_PLAINTEXT_DELTAS)
  await Storage.remove('syncPaused')
  // Listen again, as for a browser without sync. Otherwise changes made after connecting
  // it again are missed until the worker restarts.
  await initialize(options)
}

/**
 * Remove a stale sync device from the current user's account.
 * The current device is protected client-side so users do not orphan this
 * installation from the server record it needs for push/pull.
 */
export async function deleteDevice(deviceId: string, _authRetried = false): Promise<{ success: boolean; error?: string }> {
  if (authSuspended) {
    return { success: false, error: 'Auth suspended. Please re-login.' }
  }

  const localDevice = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
  if (localDevice?.deviceId === deviceId) {
    return { success: false, error: 'Cannot remove the current device.' }
  }

  try {
    const token = await AuthState.getAccessToken()
    if (!token) {
      return { success: false, error: 'Not authenticated.' }
    }

    const response = await fetch(`${options.apiBaseUrl}/api/sync/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })

    const data = await response.json().catch(() => ({} as { error?: string }))

    if (!response.ok || !data.success) {
      if (response.status === 401 && !_authRetried) {
        const retryable = await handleAuthError()
        if (retryable) return deleteDevice(deviceId, true)
        return { success: false, error: 'Session expired. Please re-login.' }
      }
      return { success: false, error: data.error || 'Failed to remove device.' }
    }

    return { success: true }
  } catch (error) {
    console.error('[SyncEngine] Delete device failed:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to remove device.',
    }
  }
}

/**
 * Disconnect this browser from the user's sync device registry.
 * Local Bluetab data is preserved; only sync identity, queues, and keys are
 * cleared so the browser can reconnect later as a fresh/restored device.
 */
export async function disconnectCurrentDevice(_authRetried = false): Promise<{ success: boolean; error?: string }> {
  if (authSuspended) {
    return { success: false, error: 'Auth suspended. Please re-login.' }
  }

  const localDevice = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
  if (!localDevice?.deviceId) {
    await clearLocalSyncRegistration()
    return { success: true }
  }

  try {
    const token = await AuthState.getAccessToken()
    if (!token) {
      return { success: false, error: 'Not authenticated.' }
    }

    const response = await fetch(`${options.apiBaseUrl}/api/sync/devices/${encodeURIComponent(localDevice.deviceId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })

    const data = await response.json().catch(() => ({} as { success?: boolean; error?: string }))

    if (!response.ok || !data.success) {
      if (response.status === 401 && !_authRetried) {
        const retryable = await handleAuthError()
        if (retryable) return disconnectCurrentDevice(true)
        return { success: false, error: 'Session expired. Please re-login.' }
      }
      return { success: false, error: data.error || 'Failed to disconnect this device.' }
    }

    await clearLocalSyncRegistration()
    return { success: true }
  } catch (error) {
    console.error('[SyncEngine] Disconnect current device failed:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to disconnect this device.',
    }
  }
}

/**
 * Clear sync data on logout.
 * Call this when user logs out.
 */
export async function clearSyncOnLogout(): Promise<void> {
  // Clear session data
  await clearAllSyncSession()

  // Clear cached key
  clearCachedKey()
  await Storage.remove(STORAGE_KEYS.DEFERRED_PLAINTEXT_DELTAS)

  // Update status
  await updateState({ status: 'disconnected' })

  console.log('[SyncEngine] Sync cleared on logout')
}

/**
 * Check if sync is set up on this device.
 */
export async function isSetup(): Promise<boolean> {
  const deviceInfo = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
  return deviceInfo !== null
}

/**
 * Check if sync key is available (user has entered password this session).
 */
export function isReady(): boolean {
  return hasCachedKey()
}

// ============================================================================
// Push (Send Changes to Server)
// ============================================================================

/**
 * Push pending deltas to the server.
 * Uses a mutex to prevent concurrent pushes from corrupting the outbound queue.
 *
 * @returns Push result
 */
export async function push(): Promise<{ success: boolean; pushed: number; error?: string }> {
  return withSyncOperation(() => pushInternal())
}

const readOwnWrites = async (): Promise<ProjectedWriteSequences> =>
  await Storage.get<ProjectedWriteSequences>(STORAGE_KEYS.PROJECTED_WRITE_SEQUENCES) ?? {}

async function recordOwnProjectedWrites(entries: OutboundQueueEntry[], accepted: NonNullable<SyncPushResponse['accepted']>) {
  const updates = await Promise.all(accepted.flatMap(({ index, seq }) => {
    const delta = entries[index]?.delta
    if (!delta || !isProjectedKey(delta.storageKey)) return []
    const key = delta.storageKey
    return [(async () => {
      const { entityId } = await decryptDelta(delta.encryptedPayload, delta.payloadIv) as ArrayDeltaPayload
      return { key, entityId, seq }
    })()]
  }))
  if (updates.length === 0) return
  const ownWrites = await readOwnWrites()
  for (const key of PROJECTED_SYNC_KEYS) {
    const versions = new Map(Object.entries(ownWrites[key] ?? {}))
    for (const update of updates) {
      if (update.key === key) versions.set(update.entityId, Math.max(versions.get(update.entityId) ?? 0, update.seq))
    }
    if (versions.size) ownWrites[key] = Object.fromEntries(versions)
  }
  await Storage.set(STORAGE_KEYS.PROJECTED_WRITE_SEQUENCES, ownWrites)
}

async function pruneOwnWrites(ownWrites: ProjectedWriteSequences, throughSeq: number): Promise<void> {
  let changed = false
  for (const key of PROJECTED_SYNC_KEYS) {
    const versions = Object.entries(ownWrites[key] ?? {})
    const remaining = versions.filter(([, seq]) => seq > throughSeq)
    if (remaining.length !== versions.length) {
      changed = true
      if (remaining.length) ownWrites[key] = Object.fromEntries(remaining)
      else delete ownWrites[key]
    }
  }
  if (changed) await Storage.set(STORAGE_KEYS.PROJECTED_WRITE_SEQUENCES, ownWrites)
}

/**
 * Internal push implementation (no mutex).
 * @param _authRetried - Internal flag to prevent infinite 401 retry loops
 */
async function pushInternal(_authRetried = false, upgrade?: ProjectedBaseline): Promise<{ success: boolean; pushed: number; error?: string }> {
  if (syncPaused || !isOnlineState) {
    return { success: false, pushed: 0, error: 'Cloud Sync is paused or offline.' }
  }
  if (authSuspended) {
    return { success: false, pushed: 0, error: 'Auth suspended. Please re-login.' }
  }
  if (!isReady()) {
    await markRestoreRequired()
    return { success: false, pushed: 0, error: 'Sync key not available.' }
  }

  const deviceId = getLocalDeviceId()
  if (!deviceId) {
    return { success: false, pushed: 0, error: 'Device not set up.' }
  }

  let totalPushed = 0

  try {
    await updateState({ status: 'syncing' })

    // Get auth token
    const token = await AuthState.getAccessToken()
    if (!token) {
      await updateState({ status: 'error' })
      return { success: false, pushed: 0, error: 'Not authenticated.' }
    }

    if (!upgrade && !await getProjectedBaseline(deviceId)) {
      const pending = await Storage.get<ProjectedBaseline>(STORAGE_KEYS.PROJECTED_BASELINE_PENDING)
      if (pending?.deviceId === deviceId) upgrade = pending
      else {
        upgrade = await prepareProjectedBaseline(deviceId, token)
        await Storage.set(STORAGE_KEYS.PROJECTED_BASELINE_PENDING, upgrade)
      }
    }

    while (true) {
      if (syncPaused || !isOnlineState) {
        return { success: false, pushed: totalPushed, error: 'Cloud Sync is paused or offline.' }
      }
      // Read queue under lock to get a consistent snapshot.
      const entries = await withQueueLock(async () => {
        const queue = await Storage.get<OutboundQueue>(STORAGE_KEYS.OUTBOUND_QUEUE)
        return queue?.entries || []
      })

      if (entries.length === 0) break

      const entriesToPush = requestBatch(entries, deviceId, 'deltas', entry => entry.delta, SYNC_PUSH_BATCH_SIZE)
      const deltas: OutboundDelta[] = entriesToPush.map((e) => e.delta)
      const request: SyncPushRequest = { deviceId, deltas }

      console.log(`[SyncEngine] Pushing ${deltas.length} delta(s)...`)

      // Send to server (NOT under lock - we don't hold the lock during network I/O)
      const response = await fetch(`${options.apiBaseUrl}/api/sync/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(request),
      })

      const data: SyncPushResponse = await response.json()

      if (!response.ok || !data.success) {
        // On 401, try refreshing the token (only once to avoid infinite loop)
        if (response.status === 401 && !_authRetried) {
          const retryable = await handleAuthError()
          if (retryable) {
            const retried = await pushInternal(true, upgrade)
            return { ...retried, pushed: totalPushed + retried.pushed }
          }
          return { success: false, pushed: totalPushed, error: 'Session expired. Please re-login.' }
        }
        if (isDeviceRegistrationError(response.status, data.error)) {
          const error = await handleDeviceRegistrationError()
          return { success: false, pushed: totalPushed, error }
        }
        console.error(`[SyncEngine] Push rejected: ${data.error || 'Unknown error'} (status=${response.status})`)
        await updateState({ status: 'error' })
        return { success: false, pushed: totalPushed, error: data.error || 'Push failed.' }
      }

      // Remove pushed entries from queue under lock.
      // Re-read the queue: new entries may have been appended by processPendingDeltas
      // while the network request was in flight.
      const pushedCount = data.accepted?.length || 0
      if (pushedCount === 0) {
        await updateState({ status: 'error' })
        return { success: false, pushed: totalPushed, error: 'Push accepted no deltas.' }
      }

      const pushedIndices = new Set(data.accepted?.map((a) => a.index) || [])
      const pushedIds = new Set(entriesToPush.filter((_, i) => pushedIndices.has(i)).map((e) => e.id))
      let remainingCount = 0

      await recordOwnProjectedWrites(entriesToPush, data.accepted ?? [])
      await withQueueLock(async () => {
        const currentQueue = await Storage.get<OutboundQueue>(STORAGE_KEYS.OUTBOUND_QUEUE)
        const remainingEntries = (currentQueue?.entries || []).filter((e) => !pushedIds.has(e.id))
        remainingCount = remainingEntries.length

        console.log(`[SyncEngine] Push batch complete: ${pushedCount} accepted, ${remainingEntries.length} remaining in queue`)
        if (remainingEntries.length > 0) {
          console.log('[SyncEngine] Continuing push with next queued batch')
        }

        await Storage.set(STORAGE_KEYS.OUTBOUND_QUEUE, {
          entries: remainingEntries,
          lastProcessedAt: Date.now(),
        } as OutboundQueue)
      })

      totalPushed += pushedCount

      if (remainingCount === 0) break
    }

    if (upgrade) {
      await Storage.set(STORAGE_KEYS.PROJECTED_BASELINE, upgrade)
      await Storage.remove(STORAGE_KEYS.PROJECTED_BASELINE_PENDING)
    }

    if (totalPushed > 0 || upgrade) {
      const result = await uploadSnapshotsInternal()
      if (!result.success) console.warn('[SyncEngine] Post-push snapshot upload failed:', result.error)
    }

    await updateState({ status: 'connected' })
    return { success: true, pushed: totalPushed }
  } catch (error) {
    console.error('[SyncEngine] Push failed:', error)
    await updateState({ status: 'error' })
    return {
      success: false,
      pushed: totalPushed,
      error: error instanceof Error ? error.message : 'Push failed.',
    }
  }
}

// ============================================================================
// Pull (Get Changes from Server)
// ============================================================================

/**
 * Pull deltas from the server since last sync.
 * Call this manually for Phase 1, or triggered by real-time in Phase 2.
 *
 * @returns Pull result
 */
async function restoreSnapshotForBacklog(deviceId: string): Promise<{
  success: boolean
  applied: number
  error?: string
}> {
  console.log('[SyncEngine] Large sync backlog detected, restoring latest snapshot first')

  const snapshotResult = await downloadSnapshots(undefined, deviceId)
  if (!snapshotResult.success) {
    return {
      success: false,
      applied: 0,
      error: snapshotResult.error || 'Snapshot backlog restore failed.',
    }
  }

  if (snapshotResult.restored === 0) {
    return {
      success: false,
      applied: 0,
      error: 'No snapshot available for backlog restore.',
    }
  }

  const catchUpResult = await pullInternal(false, true)
  console.log('[SyncEngine] Snapshot backlog restore complete')

  return {
    success: catchUpResult.success,
    applied: snapshotResult.restored + catchUpResult.applied,
    error: catchUpResult.error,
  }
}

async function fetchPullPage(deviceId: string, token: string, since: number, limit = options.batchSize) {
  const url = new URL(`${options.apiBaseUrl}/api/sync/pull`)
  url.searchParams.set('since', since.toString())
  url.searchParams.set('limit', limit.toString())
  url.searchParams.set('deviceId', deviceId)
  const response = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } })
  return { response, data: await response.json() as SyncPullResponse }
}

export async function pull(): Promise<{ success: boolean; applied: number; error?: string }> {
  if (pullInProgress) return pullInProgress
  const attempt = withSyncOperation(() => pullInternal())
  pullInProgress = attempt
  try {
    return await attempt
  } finally {
    pullInProgress = null
  }
}

async function pullInternal(_authRetried = false, _snapshotRetried = false): Promise<{
  success: boolean
  applied: number
  error?: string
}> {
  if (syncPaused || !isOnlineState) {
    return { success: false, applied: 0, error: 'Cloud Sync is paused or offline.' }
  }
  if (authSuspended) {
    return { success: false, applied: 0, error: 'Auth suspended. Please re-login.' }
  }
  if (!isReady()) {
    await markRestoreRequired()
    return { success: false, applied: 0, error: 'Sync key not available.' }
  }

  const deviceId = getLocalDeviceId()
  if (!deviceId) {
    return { success: false, applied: 0, error: 'Device not set up.' }
  }

  try {
    await updateState({ status: 'syncing' })

    let baseline = await getProjectedBaseline(deviceId)
    if (!baseline) {
      const result = await pushInternal()
      if (!result.success) return { success: false, applied: 0, error: result.error }
      baseline = await getProjectedBaseline(deviceId)
    }

    // Get last sequence
    const lastSeq = (await Storage.get<number>(STORAGE_KEYS.LAST_SEQ)) || 0

    // Get auth token
    const token = await AuthState.getAccessToken()
    if (!token) {
      await updateState({ status: 'error' })
      return { success: false, applied: 0, error: 'Not authenticated.' }
    }

    const { response, data } = await fetchPullPage(deviceId, token, lastSeq)

    if (!response.ok || !data.success) {
      if (response.status === 401 && !_authRetried) {
        const retryable = await handleAuthError()
        if (retryable) return pullInternal(true, _snapshotRetried)
        return { success: false, applied: 0, error: 'Session expired. Please re-login.' }
      }
      if (isDeviceRegistrationError(response.status, data.error)) {
        const error = await handleDeviceRegistrationError()
        return { success: false, applied: 0, error }
      }
      await updateState({ status: 'error' })
      return { success: false, applied: 0, error: data.error || 'Pull failed.' }
    }

    const deltas = data.deltas || []

    console.log(`[SyncEngine] Pull response: ${deltas.length} deltas, lastSeq=${lastSeq}`)

    const ownWrites = await readOwnWrites()

    if (deltas.length === 0) {
      if (!data.hasMore && (data.currentSeq ?? 0) > lastSeq) {
        await Storage.set(STORAGE_KEYS.LAST_SEQ, data.currentSeq)
        await pruneOwnWrites(ownWrites, data.currentSeq!)
      }
      await updateState({ status: 'connected' })
      return { success: true, applied: 0 }
    }

    if (data.hasMore && !_snapshotRetried) {
      const snapshotResult = await restoreSnapshotForBacklog(deviceId)
      if (snapshotResult.success || snapshotResult.applied > 0) {
        return snapshotResult
      }
      console.warn('[SyncEngine] Snapshot backlog restore skipped:', snapshotResult.error)
    }

    const snapshotSeqs = await getSnapshotSequences()
    const applicable = deltas.filter(delta => delta.seq > Math.max(
      snapshotSeqs[delta.storageKey] ?? 0,
      isProjectedKey(delta.storageKey) ? baseline?.throughSeq ?? 0 : 0,
    ))
    const applyResult = await applyDeltas(applicable, ownWrites)

    console.log(`[SyncEngine] Pull complete: ${applyResult.applied} applied, ${applyResult.skipped} skipped, ${applyResult.failed} failed`)
    if (applyResult.errors.some(error => error.error === 'Projected delta failed')) {
      return { success: false, applied: applyResult.applied, error: 'Could not apply projected Cloud Sync changes.' }
    }

    // Update last sequence
    const maxSeq = Math.max(...deltas.map(d => d.seq), data.hasMore ? 0 : (data.currentSeq ?? 0))
    await Storage.set(STORAGE_KEYS.LAST_SEQ, maxSeq)

    // Update device info
    const deviceInfo = await Storage.get<LocalDeviceInfo>(STORAGE_KEYS.DEVICE_INFO)
    if (deviceInfo) {
      deviceInfo.lastSeq = maxSeq
      await Storage.set(STORAGE_KEYS.DEVICE_INFO, deviceInfo)
    }

    await updateState({ status: 'connected' })

    // If there are more deltas, pull again
    if (data.hasMore) {
      const moreResult = await pullInternal(false, _snapshotRetried)
      return {
        success: moreResult.success,
        applied: applyResult.applied + moreResult.applied,
        error: moreResult.error,
      }
    }

    // After applying deltas, check if we're missing anything from the remote device
    if (applyResult.applied > 0) {
      const keys = [...legacySyncKeys, ...PROJECTED_SYNC_KEYS.filter(
        key => applicable.some(delta => delta.storageKey === key),
      )]
      try {
        await addMissingFromSnapshot(keys, ownWrites)
      } catch (error) {
        console.error('[SyncEngine] Missing data check failed:', error)
      }
    }

    await pruneOwnWrites(ownWrites, maxSeq)
    return { success: true, applied: applyResult.applied }
  } catch (error) {
    console.error('[SyncEngine] Pull failed:', error)
    await updateState({ status: 'error' })
    return {
      success: false,
      applied: 0,
      error: error instanceof Error ? error.message : 'Pull failed.',
    }
  }
}

/**
 * Full sync: push local changes, then pull remote changes.
 */
export async function sync(): Promise<{
  success: boolean
  pushed: number
  applied: number
  error?: string
}> {
  const pushResult = await push()
  if (!pushResult.success) {
    return { success: false, pushed: 0, applied: 0, error: pushResult.error }
  }

  const pullResult = await pull()
  return {
    success: pullResult.success,
    pushed: pushResult.pushed,
    applied: pullResult.applied,
    error: pullResult.error,
  }
}

// ============================================================================
// Delta Queue Management
// ============================================================================

/**
 * Handle newly generated deltas from storage changes.
 */
async function handleGeneratedDeltas(deltas: GeneratedDelta[]): Promise<void> {
  if (deltas.some(delta => delta.storageKey === 'rssFeeds' && delta.entityOp === 'add')) {
    void Storage.get<unknown[]>(PENDING_SYNC_STARS_KEY).then(pending => {
      if (pending?.length) return resolvePendingStars()
    }).catch(() => console.warn('[SyncEngine] Could not apply pending RSS stars'))
  }
  if (!isReady()) {
    await trackUpdateWork(async () => {
      await stashGeneratedDeltasForLater(deltas)
      await markRestoreRequired()
    })
    console.warn('[SyncEngine] Deltas generated but no key available — deferring plaintext deltas until key restore')
    return
  }

  // Add to pending deltas
  pendingDeltas.push(...deltas)

  // Debounce: wait for activity to settle before processing
  if (debounceTimer) {
    clearTimeout(debounceTimer)
  }

  debounceTimer = setTimeout(async () => {
    await Promise.allSettled([
      trackUpdateWork(() => processPendingDeltas()),
      trackUpdateWork(() => pushAutoSyncDeltas(pendingDeltas)),
    ])
  }, options.debounceMs)
}

/**
 * Process and queue pending deltas.
 */
async function processPendingDeltas(): Promise<void> {
  if (pendingDeltas.length === 0) return

  const toProcess = [...pendingDeltas]
  pendingDeltas = []

  try {
    await enqueueGeneratedDeltas(toProcess)

    // Auto-push whenever the device is online. Many local changes happen
    // outside the dedicated sync UI, and waiting for the 1-minute poll makes
    // cross-device sync feel broken even though the queue is healthy.
    if (isOnlineState) {
      console.log('[SyncEngine] Auto-pushing deltas...')
      push().then((result) => {
        if (!result.success) {
          console.error(`[SyncEngine] Auto-push failed: ${result.error}`)
        } else if (result.pushed === 0) {
          console.warn('[SyncEngine] Auto-push sent 0 deltas (queue may have been cleared by concurrent push)')
        }
      }).catch((error) => {
        console.error('[SyncEngine] Auto-push exception:', error)
      })
    }
  } catch (error) {
    console.error('[SyncEngine] Failed to process deltas:', error)
    // Put deltas back for retry
    pendingDeltas.unshift(...toProcess)
  }
}

// ============================================================================
// State Management
// ============================================================================

/**
 * Get current sync state.
 */
export async function getState(): Promise<SyncEngineState> {
  const queue = await Storage.get<OutboundQueue>(STORAGE_KEYS.OUTBOUND_QUEUE)

  return {
    initialized: isInitialized,
    status: currentStatus,
    isSyncing: currentStatus === 'syncing',
    lastSyncAt: lastSyncAtTimestamp,
    pendingChanges: (queue?.entries.length || 0) + pendingDeltas.length,
    lastError: lastErrorMessage,
    paused: syncPaused,
  }
}

/**
 * Get current sync status.
 */
export function getStatus(): SyncStatus {
  return currentStatus
}

/**
 * Update sync state.
 */
async function updateState(updates: Partial<SyncEngineState>): Promise<void> {
  if (updates.status) {
    currentStatus = updates.status
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'lastError')) {
    lastErrorMessage = updates.lastError ?? null
  } else if (updates.status && updates.status !== 'error' && updates.status !== 'restore-required') {
    lastErrorMessage = null
  }
  // Persist state if needed
}

// ============================================================================
// Offline Support (Phase 3)
// ============================================================================

/** Track online/offline state */
let isOnlineState = globalThis.navigator?.onLine !== false
let lastSyncAtTimestamp: number | null = null

/**
 * Check if we're currently online.
 */
export function isOnline(): boolean {
  return isOnlineState
}

/**
 * Handle coming online.
 * Flushes outbound queue and catches up on missed deltas.
 *
 * @param force - Force sync even if already online (for initial sync)
 */
export function handleOnline(force = false): Promise<void> {
  return trackUpdateWork(() => syncAfterGoingOnline(force))
}

async function syncAfterGoingOnline(force: boolean): Promise<void> {
  const wasOffline = !isOnlineState
  isOnlineState = true

  // Skip if already online and not forced
  if (!wasOffline && !force) return

  console.log('[SyncEngine] Coming online', force ? '(forced)' : '')

  if (authSuspended) {
    console.log('[SyncEngine] Auth suspended, skipping online sync')
    return
  }

  if (!isReady()) {
    await markRestoreRequired()
    console.log('[SyncEngine] Not ready, skipping online sync')
    return
  }

  if ((await Storage.get<unknown[]>(PENDING_SYNC_STARS_KEY))?.length) {
    await resolvePendingStars().catch(() => console.warn('[SyncEngine] Could not apply pending RSS stars'))
  }
  const deferredReplayResult = await processDeferredGeneratedDeltas()
  if (deferredReplayResult.error) {
    console.warn('[SyncEngine] Deferred delta replay failed:', deferredReplayResult.error)
  }

  // Bilateral sync: push local changes, then pull remote changes
  await flushOutboundQueue()
  await catchUp()
}

/**
 * Handle going offline.
 */
export function handleOffline(): void {
  if (!isOnlineState) return

  isOnlineState = false
  updateState({ status: 'offline' })
  console.log('[SyncEngine] Going offline')
}

/**
 * Flush the outbound queue with retry logic.
 * Called when coming online or manually triggered.
 *
 * @param maxRetries - Maximum retries per entry (default: 3)
 */
export function flushOutboundQueue(maxRetries = 3) {
  return withSyncOperation(() => flushOutboundQueueInternal(maxRetries))
}

async function flushOutboundQueueInternal(maxRetries: number): Promise<{
  success: boolean
  flushed: number
  failed: number
}> {
  if (!isReady() || !isOnlineState || syncPaused || authSuspended) {
    return { success: false, flushed: 0, failed: 0 }
  }

  // Read queue under lock
  const entriesToFlush = await withQueueLock(async () => {
    const queue = await Storage.get<OutboundQueue>(STORAGE_KEYS.OUTBOUND_QUEUE)
    return queue?.entries || []
  })

  const deviceId = getLocalDeviceId()
  if (deviceId && (!await getProjectedBaseline(deviceId)
    || entriesToFlush.some(entry => isProjectedKey(entry.delta.storageKey)))) {
    const result = await pushInternal()
    return { success: result.success, flushed: result.pushed, failed: Number(!result.success) }
  }

  if (entriesToFlush.length === 0) {
    return { success: true, flushed: 0, failed: 0 }
  }

  console.log(`[SyncEngine] Flushing ${entriesToFlush.length} queued entries`)

  let flushed = 0
  let failed = 0
  const flushedIds = new Set<string>()
  const updatedEntries: Map<string, OutboundQueueEntry> = new Map()

  // Keep the sync operation serialized without holding the outbound storage lock.
  for (const entry of entriesToFlush) {
    if (syncPaused || !isOnlineState || authSuspended || !isReady()) break
    if (entry.retryCount >= maxRetries) {
      // Too many retries, discard
      console.warn(`[SyncEngine] Entry ${entry.id} exceeded max retries, discarding`)
      failed++
      flushedIds.add(entry.id) // treat as consumed so it's removed from queue
      continue
    }

    try {
      // Try to push this single delta
      const result = await pushSingleDelta(entry.delta)

      if (result.success) {
        flushed++
        flushedIds.add(entry.id)
      } else {
        // Increment retry count and keep in queue
        entry.retryCount++
        entry.lastError = result.error
        updatedEntries.set(entry.id, entry)
      }
    } catch (error) {
      entry.retryCount++
      entry.lastError = error instanceof Error ? error.message : 'Unknown error'
      updatedEntries.set(entry.id, entry)
    }
  }

  // Update queue under lock: re-read to preserve entries added during the flush
  const remainingCount = await withQueueLock(async () => {
    const currentQueue = await Storage.get<OutboundQueue>(STORAGE_KEYS.OUTBOUND_QUEUE)
    const remainingEntries = (currentQueue?.entries || [])
      .filter((e) => !flushedIds.has(e.id))
      .map((e) => updatedEntries.get(e.id) ?? e)

    await Storage.set(STORAGE_KEYS.OUTBOUND_QUEUE, {
      entries: remainingEntries,
      lastProcessedAt: Date.now(),
    } as OutboundQueue)

    return remainingEntries.length
  })

  console.log(`[SyncEngine] Flush complete: ${flushed} sent, ${failed} failed, ${remainingCount} remaining`)

  return {
    success: remainingCount === 0,
    flushed,
    failed,
  }
}

/**
 * Push a single delta to the server.
 */
async function pushSingleDelta(
  delta: OutboundDelta
): Promise<{ success: boolean; error?: string }> {
  const deviceId = getLocalDeviceId()
  if (!deviceId) {
    return { success: false, error: 'Device not set up' }
  }

  const token = await AuthState.getAccessToken()
  if (!token) {
    return { success: false, error: 'Not authenticated' }
  }

  try {
    const response = await fetch(`${options.apiBaseUrl}/api/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        deviceId,
        deltas: [delta],
      }),
    })

    const data = await response.json()

    if (!response.ok || !data.success) {
      if (response.status === 401) {
        await handleAuthError()
      }
      if (isDeviceRegistrationError(response.status, data.error)) {
        const error = await handleDeviceRegistrationError()
        return { success: false, error }
      }
      return { success: false, error: data.error || 'Push failed' }
    }

    return { success: true }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Network error',
    }
  }
}

/**
 * Catch up on missed deltas since last sync.
 * Called when coming online after being offline.
 */
export async function catchUp(): Promise<{
  success: boolean
  applied: number
  error?: string
}> {
  if (!isReady() || !isOnlineState) {
    return { success: false, applied: 0, error: 'Not ready or offline' }
  }

  console.log('[SyncEngine] Catching up on missed deltas...')

  try {
    const result = await pull()

    if (result.success) {
      lastSyncAtTimestamp = Date.now()
      console.log(`[SyncEngine] Catch-up complete: ${result.applied} deltas applied`)
    }

    return result
  } catch (error) {
    console.error('[SyncEngine] Catch-up failed:', error)
    return {
      success: false,
      applied: 0,
      error: error instanceof Error ? error.message : 'Catch-up failed',
    }
  }
}

/**
 * Get the timestamp of last successful sync.
 */
export function getLastSyncAt(): number | null {
  return lastSyncAtTimestamp
}

// ============================================================================
// Snapshot Support (Full State Backup/Restore)
// ============================================================================

/**
 * Upload full state snapshots to the server.
 * Used for initial sync or periodic full backups.
 */
export function uploadSnapshots() {
  return withSyncOperation(uploadSnapshotsInternal)
}

async function uploadSnapshotsInternal(): Promise<{
  success: boolean
  uploaded: number
  error?: string
}> {
  if (!isReady()) {
    return { success: false, uploaded: 0, error: 'Sync key not available' }
  }

  const deviceId = getLocalDeviceId()
  if (!deviceId) {
    return { success: false, uploaded: 0, error: 'Device not set up' }
  }

  const token = await AuthState.getAccessToken()
  if (!token) {
    return { success: false, uploaded: 0, error: 'Not authenticated' }
  }

  let uploaded = 0
  try {
    const appliedSeq = await Storage.get<number>(STORAGE_KEYS.LAST_SEQ) ?? 0
    const snapshots: SyncSnapshotUploadRequest['snapshots'] = []

    for (const key of SYNCABLE_KEYS) {
      // A quota-limited device cannot replace the account's last complete archive snapshot.
      if (key === 'archivedGroups' && (await Storage.get<string[]>(SKIPPED_SYNC_ARCHIVES_KEY, { throwOnError: true }))?.length) continue
      const data = await readSyncValue(key)
      if (data === null || data === undefined) continue

      const encrypted = await encryptSnapshot(data)
      if (!encrypted) {
        console.warn(`[SyncEngine] Failed to encrypt ${key}`)
        continue
      }

      snapshots.push({
        storageKey: key,
        encryptedData: encrypted.encryptedData,
        dataIv: encrypted.iv,
      })
    }

    while (snapshots.length > 0) {
      const batch = requestBatch(snapshots, deviceId, 'snapshots', snapshot => snapshot)
      const request: SyncSnapshotUploadRequest = { deviceId, appliedSeq, snapshots: batch }
      const response = await fetch(`${options.apiBaseUrl}/api/sync/snapshot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(request),
      })

      const result = await response.json()
      if (!response.ok || !result.success) {
        if (response.status === 401) await handleAuthError()
        if (isDeviceRegistrationError(response.status, result.error)) {
          return { success: false, uploaded, error: await handleDeviceRegistrationError() }
        }
        return { success: false, uploaded, error: result.error || `Upload failed (HTTP ${response.status})` }
      }

      uploaded += result.inserted
      snapshots.splice(0, batch.length)
    }

    console.log(`[SyncEngine] Uploaded ${uploaded} snapshots`)
    return { success: true, uploaded }
  } catch (error) {
    console.error('[SyncEngine] Snapshot upload failed:', error)
    return {
      success: false,
      uploaded,
      error: error instanceof Error ? error.message : 'Upload failed',
    }
  }
}

/**
 * Download and restore snapshots from the server.
 * Used for new device setup or recovery.
 *
 * @param keys - Optional list of storage keys to restore (default: all)
 */
export async function downloadSnapshots(
  keys?: SyncableKey[], deviceIdOverride?: string, verifyProjectedOnly = false,
): Promise<{
  success: boolean
  restored: number
  error?: string
}> {
  if (!isReady()) {
    return { success: false, restored: 0, error: 'Sync key not available' }
  }

  const token = await AuthState.getAccessToken()
  if (!token) {
    return { success: false, restored: 0, error: 'Not authenticated' }
  }

  const deviceId = deviceIdOverride || getLocalDeviceId()
  if (!deviceId) {
    return { success: false, restored: 0, error: 'Device not set up' }
  }

  try {
    const url = new URL(`${options.apiBaseUrl}/api/sync/snapshot`)
    url.searchParams.set('deviceId', deviceId)
    if (keys && keys.length > 0) {
      url.searchParams.set('keys', keys.join(','))
    }

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })

    const result: SyncSnapshotResponse = await response.json()

    if (!response.ok || !result.success) {
      if (response.status === 401) {
        await handleAuthError()
      }
      if (isDeviceRegistrationError(response.status, result.error)) {
        const error = await handleDeviceRegistrationError()
        return { success: false, restored: 0, error }
      }
      return { success: false, restored: 0, error: result.error || 'Download failed' }
    }

    const snapshots = result.snapshots || []
    const lastSeq = await Storage.get<number>(STORAGE_KEYS.LAST_SEQ) ?? 0
    const sequences = await getSnapshotSequences()
    const baseline = await getProjectedBaseline(deviceId)
    const ownWrites = await readOwnWrites()
    const restoredSnapshots: Array<{ key: SyncableKey; data: unknown; seq: number }> = []

    // Decrypt every snapshot before applying any local writes. A wrong sync
    // password usually fails here; do not mark the device healthy on partial
    // restore.
    for (const snapshot of snapshots) {
      // Old clients may still have uploaded keys that are no longer synced (e.g. the
      // device-local Bluet bridge token); never write those from the server.
      const key = snapshot.storageKey
      if (!SYNCABLE_KEYS.includes(key) || (keys?.length && !keys.includes(key))) continue
      if (snapshot.seq < Math.max(lastSeq, sequences[key] ?? 0)) continue
      if (isProjectedKey(key) && Object.values(ownWrites[key] ?? {}).some(seq => seq > snapshot.seq)) continue
      try {
        const data = await decryptSnapshot(snapshot.encryptedData, snapshot.dataIv)
        if (data === undefined) {
          throw new Error('Invalid encrypted snapshot')
        }
        if (!verifyProjectedOnly || !isProjectedKey(key)) restoredSnapshots.push({ key, data, seq: snapshot.seq })
      } catch (error) {
        console.error(`[SyncEngine] Failed to restore ${snapshot.storageKey}:`, error)
        return {
          success: false,
          restored: 0,
          error: 'Unable to decrypt sync data. Check your sync password.',
        }
      }
    }

    let restored = 0
    // Folders and subscriptions must exist before stars are reconciled.
    for (const key of SYNCABLE_KEYS) {
      const snapshot = restoredSnapshots.find(entry => entry.key === key)
      if (!snapshot) continue
      await applySnapshot(key, snapshot.data, !baseline)
      if (!isProjectedKey(key) || baseline) sequences[key] = snapshot.seq
      restored++
      console.log(`[SyncEngine] Restored ${key}`)
    }

    if (restored > 0) {
      await Storage.set(STORAGE_KEYS.SNAPSHOT_SEQUENCES, sequences)
      // A newer snapshot for one key cannot cover deltas for an older or missing one.
      // Replay from the oldest checkpoint and skip covered deltas.
      const legacySeqs = restoredSnapshots.filter(s => !isProjectedKey(s.key)).map(s => s.seq)
      const legacySeq = legacySeqs.length ? Math.max(lastSeq, Math.min(...legacySeqs)) : lastSeq
      const projectedSeq = Math.min(...PROJECTED_SYNC_KEYS.map(key =>
        Math.max(lastSeq, sequences[key] ?? 0, baseline?.throughSeq ?? 0)))
      const nextSeq = verifyProjectedOnly ? legacySeq : Math.min(legacySeq, projectedSeq)
      if (nextSeq > lastSeq) await Storage.set(STORAGE_KEYS.LAST_SEQ, nextSeq)
    }

    console.log(`[SyncEngine] Restored ${restored} snapshots`)
    return { success: true, restored }
  } catch (error) {
    console.error('[SyncEngine] Snapshot download failed:', error)
    return {
      success: false,
      restored: 0,
      error: error instanceof Error ? error.message : 'Download failed',
    }
  }
}

/**
 * Initialize online/offline listeners.
 */
let connectivityListening = false

function initializeConnectivityListeners(): void {
  if (connectivityListening) return
  const target = (typeof globalThis !== 'undefined' && typeof (globalThis as EventTarget).addEventListener === 'function')
    ? (globalThis as EventTarget)
    : (typeof window !== 'undefined' ? window : null)
  if (!target) return
  connectivityListening = true

  target.addEventListener('online', () => {
    handleOnline().catch((error) => {
      console.error('[SyncEngine] Online handler error:', error)
    })
  })

  target.addEventListener('offline', () => {
    handleOffline()
  })
}

// ============================================================================
// Post-Pull Missing Data Check
// ============================================================================

/**
 * Entity with an ID field.
 */
interface IdentifiableEntity {
  id: string
  [key: string]: unknown
}

/**
 * After applying deltas, download the pushing device's full snapshot
 * and add any items that exist on remote but are missing locally.
 *
 * Only ADDS missing data - never modifies or removes existing local data.
 */
async function addMissingFromSnapshot(keys: SyncableKey[], ownWrites: ProjectedWriteSequences): Promise<void> {
  const snapshots = await downloadSnapshotsForVerification(keys)
  if (!snapshots) return

  const lastSeq = await Storage.get<number>(STORAGE_KEYS.LAST_SEQ) ?? 0
  const sequences = await getSnapshotSequences()
  for (const key of keys) {
    const snapshot = snapshots.find(entry => entry.storageKey === key)
    if (!snapshot || snapshot.seq < Math.max(lastSeq, sequences[key] ?? 0)) continue
    const remoteData = await decryptSnapshot(snapshot.encryptedData, snapshot.dataIv)
    if (!remoteData) continue

    if (isProjectedKey(key)) {
      const entities = snapshotEntities(remoteData).filter(entity => snapshot.seq > ownWriteSequence(ownWrites, key, entity.id))
      if (entities.length) await applySnapshot(key, entities, true)
      continue
    }
    const localData = await readSyncValue(key)
    const result = isArrayKey(key)
      ? addMissingEntities(localData, remoteData)
      : addMissingFields(localData, remoteData)
    if (result) {
      await applySnapshot(key, result.data)
      console.log(`[SyncEngine] Added ${result.added} missing items to ${key}`)
    }
  }
}

/**
 * Find entities in remote array that don't exist locally (by ID) and add them.
 * Existing local entities are never touched.
 */
function addMissingEntities(
  local: unknown,
  remote: unknown
): { data: IdentifiableEntity[]; added: number } | null {
  const localArr = (local as IdentifiableEntity[]) || []
  const remoteArr = (remote as IdentifiableEntity[]) || []

  const localIds = new Set(localArr.map((e) => e.id))
  const missing = remoteArr.filter((e) => !localIds.has(e.id))

  if (missing.length === 0) return null

  return { data: [...localArr, ...missing], added: missing.length }
}

/**
 * Find fields in remote object that don't exist locally and add them.
 * Existing local fields are never touched.
 */
function addMissingFields(
  local: unknown,
  remote: unknown
): { data: Record<string, unknown>; added: number } | null {
  const localObj = (local as Record<string, unknown>) || {}
  const remoteObj = (remote as Record<string, unknown>) || {}

  let added = 0
  const merged = { ...localObj }

  for (const field of Object.keys(remoteObj)) {
    if (!(field in localObj)) {
      merged[field] = remoteObj[field]
      added++
    }
  }

  if (added === 0) return null

  return { data: merged, added }
}

/**
 * Download snapshots from server for verification (without applying).
 * Returns raw snapshot data for comparison.
 */
async function downloadSnapshotsForVerification(keys: SyncableKey[]): Promise<
  Array<{ storageKey: string; encryptedData: string; dataIv: string; seq: number }> | null
> {
  const token = await AuthState.getAccessToken()
  if (!token) return null
  const deviceId = getLocalDeviceId()
  if (!deviceId) return null

  try {
    const url = new URL(`${options.apiBaseUrl}/api/sync/snapshot`)
    url.searchParams.set('deviceId', deviceId)
    url.searchParams.set('keys', keys.join(','))

    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    })

    const result: SyncSnapshotResponse = await response.json()
    if (!response.ok || !result.success || !result.snapshots) {
      if (isDeviceRegistrationError(response.status, result.error)) {
        await handleDeviceRegistrationError()
      }
      return null
    }

    return result.snapshots
  } catch (error) {
    console.error('[SyncEngine] Snapshot download for verification failed:', error)
    return null
  }
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Generate a unique device ID.
 */
function generateDeviceId(): string {
  return `bt-${Date.now()}-${Math.random().toString(36).substring(2, 15)}`
}

/**
 * Generate a unique ID for queue entries.
 */
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
}

// ============================================================================
// Export for external use
// ============================================================================

export const SyncEngine = {
  initialize,
  shutdown,
  // Pause / resume (user toggle)
  pause,
  resume,
  isPaused,
  // Auto-sync (recommended)
  autoSetup,
  getDevices,
  deleteDevice,
  disconnectCurrentDevice,
  clearSyncOnLogout,
  clearAuthSuspension,
  // Legacy manual setup (deprecated)
  setupSync,
  restoreSync,
  // State
  isSetup,
  isReady,
  push,
  pull,
  sync,
  getState,
  getStatus,
  notifyUIActive,
  notifyUIInactive,
  // Offline support (Phase 3)
  isOnline,
  handleOnline,
  handleOffline,
  flushOutboundQueue,
  catchUp,
  getLastSyncAt,
  // Snapshot support
  uploadSnapshots,
  downloadSnapshots,
}

export default SyncEngine
