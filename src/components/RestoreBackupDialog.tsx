import { showSavedAddressFailures } from '@/components/saved-address-feedback';
import { useState } from 'react';
import { FolderPlus, ExternalLink, HardDrive, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { BackupService } from '@/services/backup-service';
import { hasBackupSettings } from '@/services/backup-payload';
import { applyBackupAppearance, formatBackupRestoreWarning } from '@/services/bluetab-backup-import-service';
import { ToastManager } from '@/components/Toast';
import { BackupReplacementChoice, BackupSettingsChoice } from '@/components/BackupReplacementChoice';
import { formatDateTime, formatNumber } from '@/i18n/format';
import { isolateBidi } from '@/i18n/bidi';
import type { BackupSnapshot } from '@/types/productivity';

export interface RestoreBackupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  snapshot: BackupSnapshot | null;
}

export function RestoreBackupDialog({
  open,
  onOpenChange,
  snapshot,
}: RestoreBackupDialogProps) {
  const { t } = useTranslation();
  const [isRestoring, setIsRestoring] = useState(false);

  const [restoreSettings, setRestoreSettings] = useState(false);
  const [replaceMatching, setReplaceMatching] = useState(false);

  if (!snapshot) return null;

  const handleRestore = async (mode: 'group' | 'window' | 'savedData') => {
    if (isRestoring) return;
    setIsRestoring(true);

    try {
      const restored = await BackupService.restore(snapshot.id, mode, restoreSettings, { replaceMatching });
      if (!restored) throw new Error(t('dialogs.restoreBackup.restoreFailed'));
      if (restored.restoreResult) await applyBackupAppearance(restored.restoreResult);
      const actionLabel =
        mode === 'group'
          ? t('dialogs.restoreBackup.savedAsGroup')
          : mode === 'window' ? t('dialogs.restoreBackup.openedInWindows') : t('dialogs.restoreBackup.savedDataRestored');
      const toast = ToastManager.getInstance();
      const warning = restored.restoreResult && formatBackupRestoreWarning(restored.restoreResult);
      if (warning) toast.warning(`${actionLabel} ${warning}`);
      else if (!restored.addressFailures?.length) toast.success(actionLabel);
      showSavedAddressFailures(restored.addressFailures ?? []);
      onOpenChange(false);
    } catch (error) {
      ToastManager.getInstance().error(
        (error as Error).message || t('dialogs.restoreBackup.restoreFailed'),
      );
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('dialogs.restoreBackup.title')}</DialogTitle>
          <DialogDescription>
            {t('dialogs.restoreBackup.description', {
              count: snapshot.windows.length,
              date: isolateBidi(formatDateTime(snapshot.timestamp), 'ltr'),
              tabs: formatNumber(snapshot.totalTabs),
            })}
          </DialogDescription>
        </DialogHeader>
        {snapshot.savedData && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t('dataSafety.restoreSavedData')}</p>
            <BackupReplacementChoice checked={replaceMatching} onChange={setReplaceMatching} disabled={isRestoring} />
            {hasBackupSettings(snapshot.savedData) && (
              <BackupSettingsChoice checked={restoreSettings} onChange={setRestoreSettings} disabled={isRestoring} />
            )}
          </div>
        )}

        {isRestoring ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
            <span className="ms-2 text-sm text-muted-foreground">
              {t('dialogs.restoreBackup.restoring')}
            </span>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <button
              onClick={() => handleRestore('group')}
              className="w-full flex items-start gap-3 p-4 border border-border rounded-lg hover:bg-accent transition-colors text-start"
            >
              <FolderPlus className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-foreground">
                  {t('dialogs.restoreBackup.saveAsGroupTitle')}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('dialogs.restoreBackup.saveAsGroupDescription')}
                </p>
              </div>
            </button>

            <button
              onClick={() => handleRestore('window')}
              className="w-full flex items-start gap-3 p-4 border border-border rounded-lg hover:bg-accent transition-colors text-start"
            >
              <ExternalLink className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-foreground">
                  {t('dialogs.restoreBackup.openInWindowTitle')}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('dialogs.restoreBackup.openInWindowDescription')}
                </p>
              </div>
            </button>
            {snapshot.savedData && (
              <button
                onClick={() => handleRestore('savedData')}
                className="w-full flex items-start gap-3 p-4 border border-border rounded-lg hover:bg-accent transition-colors text-start"
              >
                <HardDrive className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                <span className="font-medium text-foreground">{t('dialogs.restoreBackup.savedDataOnly')}</span>
              </button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
