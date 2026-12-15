import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { isolateBidi } from '@/i18n/bidi';
import { HardDrive, RotateCw } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { formatCompactPastTime, formatDateTime, formatNumber } from '@/i18n/format';
import { BackupService, DEFAULT_BACKUP_SETTINGS, isCompleteBackup } from '@/services/backup-service';
import { downloadBackupFile } from '@/services/backup-payload';
import { formatBackupSections } from '@/services/bluetab-backup-import-service';
import { Button } from '@/components/ui/button';
import { BackupExclusions } from './BackupExclusions';
import { RestoreBackupDialog } from '@/components/RestoreBackupDialog';
import { ToastManager } from '@/components/Toast';
import type { BackupSnapshot, BackupSettings, BackupSection } from '@/types/productivity';

type Frequency = BackupSettings['frequency'];

const FREQUENCY_OPTIONS: Frequency[] = ['hourly', 'daily', 'weekly', 'monthly'];

function formatSnapshotDate(timestamp: number): string {
  return formatDateTime(timestamp, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${formatNumber(bytes)}B`;
  const kb = Math.round(bytes / 1024);
  return `${formatNumber(kb)}KB`;
}

export function SessionBackupSettings() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<BackupSettings>(DEFAULT_BACKUP_SETTINGS);
  const [snapshots, setSnapshots] = useState<BackupSnapshot[]>([]);
  const [restoreTarget, setRestoreTarget] = useState<BackupSnapshot | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isToggling, setIsToggling] = useState(false);
  const [, refreshRelativeTime] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => refreshRelativeTime(value => value + 1), 60_000);
    return () => clearInterval(interval);
  }, []);

  // Load data on mount
  useEffect(() => {
    const loadData = async () => {
      const backupSettings = await BackupService.getSettings();
      setSettings(backupSettings);

      const snaps = await BackupService.listSnapshots();
      setSnapshots(snaps);
    };
    loadData();
  }, []);

  // Listen for storage changes
  useEffect(() => {
    const listener = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if (changes.backupSettings) {
        setSettings(
          changes.backupSettings.newValue || DEFAULT_BACKUP_SETTINGS,
        );
      }
      if (changes.sessionBackups) {
        const snaps: BackupSnapshot[] = changes.sessionBackups.newValue || [];
        setSnapshots([...snaps].reverse().sort((a, b) => b.timestamp - a.timestamp));
      }
    };
    chrome.storage.local.onChanged.addListener(listener);
    return () => chrome.storage.local.onChanged.removeListener(listener);
  }, []);

  const handleToggle = async (enabled: boolean) => {
    setIsToggling(true);
    try {
      if (enabled) {
        await BackupService.enable();
        ToastManager.getInstance().success(t('settings.sessionBackup.enabledToast'));
      } else {
        await BackupService.disable();
        ToastManager.getInstance().success(t('settings.sessionBackup.disabledToast'));
      }
    } catch {
      ToastManager.getInstance().error(t('settings.sessionBackup.toggleError'));
    } finally {
      setIsToggling(false);
    }
  };

  const handleFrequencyChange = async (freq: Frequency) => {
    try {
      await BackupService.setFrequency(freq);
      ToastManager.getInstance().success(
        t('settings.sessionBackup.frequencyToast', {
          frequency: t(`settings.sessionBackup.frequencies.${freq}`),
        }),
      );
    } catch {
      ToastManager.getInstance().error(t('settings.sessionBackup.frequencyError'));
    }
  };

  const handleCapture = async () => {
    setIsCapturing(true);
    const toast = ToastManager.getInstance();
    try {
      const response: { success: boolean; missingSections?: BackupSection[] } =
        await chrome.runtime.sendMessage({ action: 'sessionBackup:capture' });
      if (!response?.success) throw new Error('Capture failed');
      if (response.missingSections?.length) {
        toast.warning(t('settings.sessionBackup.capturePartial', { sections: formatBackupSections(response.missingSections) }));
      } else {
        toast.success(t('settings.sessionBackup.captureComplete'));
      }
    } catch {
      toast.error(t('settings.sessionBackup.captureFailed'));
    } finally {
      setIsCapturing(false);
    }
  };

  const handleDownload = (snapshot: BackupSnapshot) => {
    try {
      const missingSections: BackupSection[] = snapshot.missingSections ?? (snapshot.savedData && !isCompleteBackup(snapshot) ? ['rss'] : []);
      downloadBackupFile(snapshot.savedData ?? {}, snapshot.timestamp, missingSections, {
        capturedAt: snapshot.timestamp, windows: snapshot.windows,
      });
    } catch (error) {
      ToastManager.getInstance().error(t('components.backupStatus.exportFailed', { message: isolateBidi((error as Error).message) }));
    }
  };

  const lastBackup = snapshots.length > 0 ? snapshots[0] : null;

  return (
    <div className="pt-4 border-t border-border">
      <div className="flex items-center gap-2 mb-4">
        <h3 className="text-base font-semibold text-text-strong flex items-center gap-2">
          <HardDrive className="w-5 h-5" />
          {t('settings.sessionBackup.title')}
        </h3>
        <BackupExclusions session />
      </div>

      <div className="space-y-6">
        {/* Enable Toggle */}
        <div className="flex items-center justify-between">
          <div>
            <label
              htmlFor="backup-toggle"
              className="text-sm font-medium text-text-strong"
            >
              {t('settings.sessionBackup.enableTitle')}
            </label>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t('settings.sessionBackup.enableDescription')}
            </p>
          </div>
          <Switch
            id="backup-toggle"
            checked={settings.enabled}
            onCheckedChange={handleToggle}
            disabled={isToggling}
          />
        </div>

        {/* Frequency Selector */}
        <div>
          <label className="text-sm font-medium text-text-strong mb-2 block">
            {t('settings.sessionBackup.frequency')}
          </label>
          <div className="flex flex-wrap gap-2">
            {FREQUENCY_OPTIONS.map((opt) => (
              <button
                key={opt}
                onClick={() => handleFrequencyChange(opt)}
                disabled={!settings.enabled}
                className={`px-3 py-1.5 text-sm rounded-lg border transition-colors ${
                  settings.frequency === opt
                    ? 'border-primary bg-primary/10 text-primary font-medium'
                    : 'border-border text-muted-foreground hover:border-primary/50 hover:text-foreground'
                } disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                {t(`settings.sessionBackup.frequencies.${opt}`)}
              </button>
            ))}
          </div>
        </div>

        <Button variant="secondary" onClick={handleCapture} disabled={isCapturing}>
          {t(isCapturing ? 'settings.sessionBackup.capturing' : 'settings.sessionBackup.captureNow')}
        </Button>

        {/* Last Backup Indicator */}
        {lastBackup ? (
          <div className="text-sm text-muted-foreground">
            {t('settings.sessionBackup.lastBackup', {
              time: isolateBidi(formatCompactPastTime(lastBackup.timestamp), 'ltr'),
            })}
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">{t('settings.sessionBackup.noBackupYet')}</div>
        )}

        {/* Backup History */}
        <div>
          <h4 className="text-sm font-medium text-text-strong mb-2">
            {t('settings.sessionBackup.history')}
          </h4>

          {snapshots.length === 0 ? (
            <div className="p-4 rounded-md bg-muted text-center">
              <p className="text-sm text-muted-foreground">
                {settings.enabled
                  ? t('settings.sessionBackup.emptyEnabled')
                  : t('settings.sessionBackup.emptyDisabled')}
              </p>
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto border border-border rounded-lg divide-y divide-border">
              {snapshots.map((snapshot) => (
                <div
                  key={snapshot.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
                >
                  <div className="flex flex-col min-w-0 flex-1 me-3">
                    <time dir="ltr" className="text-foreground">
                      {formatSnapshotDate(snapshot.timestamp)}
                    </time>
                    <span dir="ltr" className="text-xs text-muted-foreground">
                      {t('settings.sessionBackup.tabs', { count: snapshot.totalTabs })},{' '}
                      {t('settings.sessionBackup.groups', { count: snapshot.totalGroups })}{' '}
                      ({formatBytes(snapshot.sizeBytes)})
                    </span>
                    {(Boolean(snapshot.missingSections?.length) || (snapshot.savedData && !isCompleteBackup(snapshot))) && (
                      <span className="text-xs text-warning">{t('settings.sessionBackup.incomplete')}</span>
                    )}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => handleDownload(snapshot)}>
                    {t('common.download')}
                  </Button>
                  <button
                    onClick={() => setRestoreTarget(snapshot)}
                    className="flex-shrink-0 flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-full border border-border text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
                  >
                    <RotateCw className="w-3 h-3" />
                    {t('common.restore')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Restore Dialog */}
      <RestoreBackupDialog
        key={restoreTarget?.id}
        open={!!restoreTarget}
        onOpenChange={(open) => {
          if (!open) setRestoreTarget(null);
        }}
        snapshot={restoreTarget}
      />
    </div>
  );
}
