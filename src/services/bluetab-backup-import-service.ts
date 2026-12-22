/// <reference lib="es2021.intl" />
import type { AddressFailure } from '@/platform/open-saved-address';
import { getLocaleTag, t } from '@/i18n';
import type { BackupSavedData, BackupSection, BackupSessionAction } from '@/types/productivity';
import { ThemeManager } from '@/utils/theme';
import { textSizeService } from '@/utils/TextSizeService';
import { BackupService } from './backup-service';
import { isNewerBackupFormat } from './backup-payload';
import { restoreBackupPayload, type BackupRestoreResult } from './backup-restore';
import { parseBackupSession, restoreBackupSession } from './backup-session';

export async function importBlueTabBackup(
  data: unknown, sessionAction: BackupSessionAction = 'none',
  { replaceMatching = false, restoreSettings = true } = {},
): Promise<BackupRestoreResult & { sessionWindowsOpened?: number; addressFailures?: AddressFailure[] }> {
  if (isNewerBackupFormat(data)) throw new Error(t('components.backupStatus.newerFormat'));
  if (!data || typeof data !== 'object') throw new Error(t('components.backupStatus.invalidBackup'));
  const session = 'session' in data ? parseBackupSession(data.session) : undefined;
  if (!session && !Array.isArray((data as BackupSavedData).groups)) {
    throw new Error(t('components.backupStatus.invalidBackup'));
  }

  const result = await restoreBackupPayload(data as BackupSavedData, { restoreSettings, replaceMatching });
  await applyBackupAppearance(result);
  if (result.backupSettingsRestored) {
    try {
      await BackupService.ensureScheduled();
    } catch (error) {
      console.warn('[BlueTab][Backup] Could not schedule restored backups:', error);
      result.failedSections.push('backupSettings');
    }
  }
  if (!session || sessionAction === 'none') return result;
  try {
    const restored = await restoreBackupSession(session.session, sessionAction);
    if (restored.updatedGroups) result.updatedGroups = restored.updatedGroups;
    result.groupsImported += restored.groupsAdded;
    result.tabCount += restored.tabsSaved;
    return { ...result, sessionWindowsOpened: restored.windowsOpened, addressFailures: restored.addressFailures };
  } catch (error) {
    console.warn('[BlueTab][Backup] Could not restore the browser session:', error);
    result.failedSections.push('windows');
    return result;
  }
}

export async function applyBackupAppearance(result: BackupRestoreResult): Promise<void> {
  try {
    if (result.updatedSettings?.theme) ThemeManager.applyTheme(result.updatedSettings.theme);
  } catch (error) {
    console.warn('[BlueTab][Backup] Could not apply restored theme:', error);
    result.failedSections.push('settings');
  }
  try {
    if (result.updatedTextSize) await textSizeService.applyTextSize(result.updatedTextSize, { persist: false });
  } catch (error) {
    console.warn('[BlueTab][Backup] Could not apply restored text size:', error);
    if (!result.failedSections.includes('textSettings')) result.failedSections.push('textSettings');
  }
}

export function formatBackupSections(sections: readonly BackupSection[]): string {
  return new Intl.ListFormat(getLocaleTag()).format(sections.map(section => t(`components.backupStatus.sections.${section}`)));
}

export function formatBlueTabBackupImportSuccess(result: BackupRestoreResult): string {
  const counts = [
    ['groups', result.groupsImported], ['archives', result.archiveCount], ['rules', result.flowRulesCount],
    ['memory', result.groupMemoryCount], ['projects', result.projectsCount], ['feeds', result.feedsCount],
    ['notes', result.notesCount], ['reminders', result.remindersCount],
  ] as const;
  const items = counts.filter(([, count]) => count > 0)
    .map(([key, count]) => t(`components.backupStatus.importCounts.${key}`, { count }));
  return items.length
    ? t('components.backupStatus.imported', { items: new Intl.ListFormat(getLocaleTag()).format(items) })
    : t('components.backupStatus.importComplete');
}

export function formatBackupRestoreWarning(result: BackupRestoreResult): string {
  return [
    result.focusSettingsKept && t('components.backupStatus.focusSettingsKept'),
    result.archivesSkipped > 0 && t('components.backupStatus.archivesSkipped', { count: result.archivesSkipped }),
    result.failedSections.length > 0 && t('components.backupStatus.restorePartial', {
      sections: formatBackupSections(result.failedSections),
    }),
  ].filter(Boolean).join(' ');
}
