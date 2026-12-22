import type { AddressFailure } from '@/platform/open-saved-address';
import { restoreBackupSession } from './backup-session';
import { isBrowserInternalUrl } from '@/platform/extension-platform';
import { ALARM_NAMES } from '@/config/alarms';
import { Storage } from '@/utils/storage';
import { trackUpdateWork } from '@/utils/update-work';
import { collectBackupPayload } from './backup-payload';
import { restoreBackupPayload, type BackupRestoreResult } from './backup-restore';
import type {
  BackupSnapshot,
  BackupSection,
  BackupWindow,
  BackupTab,
  BackupTabGroup,
  BackupSettings,
} from '@/types/productivity';

const LOG_PREFIX = '[BlueTab][Backup]';
const MAX_SNAPSHOTS = 10;
export const MAX_SAVED_DATA_SNAPSHOTS = 3;
const OVERSIZED_THRESHOLD = 50 * 1024; // 50KB

const FREQUENCY_MAP: Record<BackupSettings['frequency'], number> = {
  hourly: 60,
  daily: 1440,
  weekly: 10080,
  monthly: 43200,
};

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = { enabled: true, frequency: 'weekly' };

export function isCompleteBackup(snapshot: BackupSnapshot): boolean {
  return snapshot.missingSections ? snapshot.missingSections.length === 0 : Boolean(snapshot.savedData?.rss);
}

const MINUTE = 60_000;

export class BackupService {
  private static pendingCapture: Promise<BackupSnapshot> | undefined;

  static capture(): Promise<BackupSnapshot> {
    if (!this.pendingCapture) {
      this.pendingCapture = trackUpdateWork(() => this.captureSnapshot()).finally(() => { this.pendingCapture = undefined; });
    }
    return this.pendingCapture;
  }

  private static async captureSnapshot(): Promise<BackupSnapshot> {
    const missingWindowSections = new Set<BackupSection>();
    const [windows, { savedData, missingSections }] = await Promise.all([
      chrome.windows.getAll({ populate: true }).catch(error => {
        console.warn(`${LOG_PREFIX} Could not capture open windows:`, error);
        missingWindowSections.add('windows');
        return [];
      }),
      collectBackupPayload(),
    ]);
    const backupWindows: BackupWindow[] = [];

    for (const win of windows) {
      if (win.type !== 'normal' || win.incognito) continue;

      const tabs: BackupTab[] = (win.tabs || [])
        .filter(tab => !tab.incognito && tab.url && !isBrowserInternalUrl(tab.url))
        .map((t: chrome.tabs.Tab) => ({
          url: t.url!,
          title: t.title || '',
          favicon: t.favIconUrl,
          pinned: t.pinned || false,
          groupId: t.groupId ?? -1,
          index: t.index,
        }));

      // Capture native tab groups for this window
      const groups = await chrome.tabGroups.query({ windowId: win.id }).catch(error => {
        console.warn(`${LOG_PREFIX} Could not capture browser tab groups:`, error);
        missingWindowSections.add('tabGroups');
        return [];
      });
      const tabGroups: BackupTabGroup[] = groups.map((g: chrome.tabGroups.TabGroup) => ({
        id: g.id,
        title: g.title,
        color: g.color,
        collapsed: g.collapsed,
      }));

      backupWindows.push({
        id: win.id!,
        focused: win.focused || false,
        tabs,
        tabGroups,
      });
    }

    const snapshot: BackupSnapshot = {
      savedData,
      missingSections: [...missingSections, ...missingWindowSections],
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      windows: backupWindows,
      totalTabs: backupWindows.reduce((sum, w) => sum + w.tabs.length, 0),
      totalGroups: backupWindows.reduce((sum, w) => sum + w.tabGroups.length, 0),
      sizeBytes: 0,
    };

    // The threshold only strips favicons from open tabs. Saved data, including
    // the full Brain Dump inbox, is kept at any size in these snapshots.
    let serialized = JSON.stringify(snapshot);
    snapshot.sizeBytes = serialized.length;

    if (snapshot.sizeBytes > OVERSIZED_THRESHOLD) {
      console.log(
        `${LOG_PREFIX} Snapshot ${snapshot.sizeBytes} bytes exceeds ${OVERSIZED_THRESHOLD}B threshold, stripping favicons`,
      );
      for (const win of snapshot.windows) {
        for (const tab of win.tabs) {
          tab.favicon = '';
        }
      }
      // Recalculate size after stripping
      serialized = JSON.stringify(snapshot);
      snapshot.sizeBytes = serialized.length;
    }

    await Storage.atomicUpdate<BackupSnapshot[]>('sessionBackups', current => {
      const ordered = [...(current ?? []), snapshot].sort((a, b) => a.timestamp - b.timestamp);
      const complete = ordered.filter(item => item.savedData && isCompleteBackup(item))
        .slice(-MAX_SAVED_DATA_SNAPSHOTS);
      const keepData = new Set([...complete, snapshot]);
      // Reserve history slots for the complete copies even after more than ten failed captures.
      const recent = ordered.filter(item => !keepData.has(item)).slice(-(MAX_SNAPSHOTS - keepData.size));
      const keepHistory = new Set([...recent, ...keepData]);
      return ordered.filter(item => keepHistory.has(item)).map(item => {
        if (keepData.has(item) || !item.savedData) return item;
        const { savedData: _savedData, ...windowsOnly } = item;
        windowsOnly.sizeBytes = JSON.stringify(windowsOnly).length;
        return windowsOnly;
      });
    }, [], { throwOnError: true });

    console.log(
      `${LOG_PREFIX} Captured snapshot: ${snapshot.totalTabs} tabs, ${snapshot.totalGroups} groups, ${snapshot.sizeBytes} bytes`,
    );
    return snapshot;
  }

  /** Merge saved data and optionally recreate browser windows. */
  static async restore(
    snapshotId: string,
    mode: 'window' | 'group' | 'savedData',
    restoreSettings = false,
    { replaceMatching = false } = {},
  ): Promise<(BackupSnapshot & { restoreResult?: BackupRestoreResult; addressFailures?: AddressFailure[] }) | undefined> {
    const snapshots = await Storage.get<BackupSnapshot[]>('sessionBackups', { throwOnError: true }) ?? [];
    const snapshot = snapshots.find(item => item.id === snapshotId);
    if (!snapshot) return undefined;

    const restoreResult = snapshot.savedData
      ? await restoreBackupPayload(snapshot.savedData, { restoreSettings, session: true, replaceMatching })
      : undefined;
    if (restoreResult?.backupSettingsRestored) {
      try {
        await this.ensureScheduled();
      } catch (error) {
        console.warn(`${LOG_PREFIX} Could not schedule restored backups:`, error);
        restoreResult.failedSections.push('backupSettings');
      }
    }

    const session = mode !== 'savedData'
      ? await restoreBackupSession({ capturedAt: snapshot.timestamp, windows: snapshot.windows }, mode)
      : undefined;
    return { ...snapshot, restoreResult, addressFailures: session?.addressFailures };
  }

  /**
   * List all backup snapshots, sorted by timestamp descending (newest first).
   */
  static async listSnapshots(): Promise<BackupSnapshot[]> {
    const snapshots =
      (await Storage.get<BackupSnapshot[]>('sessionBackups')) || [];
    return [...snapshots].reverse().sort((a, b) => b.timestamp - a.timestamp);
  }

  static async enable(): Promise<void> {
    await this.updateSettings({ enabled: true });
  }

  static async disable(): Promise<void> {
    await this.updateSettings({ enabled: false });
  }

  static async setFrequency(frequency: BackupSettings['frequency']): Promise<void> {
    await this.updateSettings({ frequency });
  }

  private static async updateSettings(changes: Partial<BackupSettings>): Promise<void> {
    await Storage.atomicUpdate<BackupSettings>('backupSettings', current => ({
      ...DEFAULT_BACKUP_SETTINGS, ...current, ...changes,
    }), DEFAULT_BACKUP_SETTINGS, { throwOnError: true });
    await this.ensureScheduled();
  }

  static async getSettings(): Promise<BackupSettings> {
    const stored = await Storage.get<Partial<BackupSettings>>('backupSettings', { throwOnError: true });
    return { ...DEFAULT_BACKUP_SETTINGS, ...stored };
  }

  /** Reconcile the next due time with the last capture, including after a worker restart. */
  static async ensureScheduled(): Promise<void> {
    const settings = await this.getSettings();
    if (!settings.enabled) {
      await chrome.alarms.clear(ALARM_NAMES.SESSION_BACKUP);
      return;
    }
    const periodInMinutes = FREQUENCY_MAP[settings.frequency] ?? FREQUENCY_MAP.weekly;
    const [snapshots, alarm] = await Promise.all([
      Storage.get<BackupSnapshot[]>('sessionBackups', { throwOnError: true }),
      chrome.alarms.get(ALARM_NAMES.SESSION_BACKUP),
    ]);
    const now = Date.now();
    const last = Math.max(0, ...(snapshots ?? []).map(snapshot => snapshot.timestamp));
    const due = last + periodInMinutes * MINUTE;
    const pendingFirstBackup = !last || due <= now;
    const when = pendingFirstBackup ? now + MINUTE : due;
    if (alarm?.periodInMinutes === periodInMinutes) {
      if (pendingFirstBackup && alarm.scheduledTime >= now - MINUTE && alarm.scheduledTime <= when) return;
      if (!pendingFirstBackup && Math.abs(alarm.scheduledTime - when) < MINUTE) return;
    }
    await chrome.alarms.create(ALARM_NAMES.SESSION_BACKUP, { when, periodInMinutes });
  }
}
