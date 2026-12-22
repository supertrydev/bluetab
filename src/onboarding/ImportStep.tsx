import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackupReplacementChoice } from '@/components/BackupReplacementChoice';
import { Button } from '@/components/ui/button';
import { convertToTabGroups } from '@/services/bookmark-import-service';
import { formatBackupRestoreWarning, formatBlueTabBackupImportSuccess } from '@/services/bluetab-backup-import-service';
import { analyzeImportFile, type ImportAnalysis } from '@/services/import-format-service';
import {
  appendImportedGroups, collectBookmarkFolderIds, hasSavedImportData, IMPORT_FILE_EXTENSIONS,
  loadImportBookmarks, prepareOnboardingFile, readImportFile, restoreImportedBackup, summarizeImportGroups,
} from '@/services/tab-import';
import type { TabGroup } from '@/types/models';
import { Storage } from '@/utils/storage';

export function ImportStep() {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const previewPanel = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [links, setLinks] = useState('');
  const [preview, setPreview] = useState<ImportAnalysis | null>(null);
  const [hasSavedData, setHasSavedData] = useState(false);
  const [replaceMatching, setReplaceMatching] = useState(false);
  const [saveSession, setSaveSession] = useState(true);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');

  useEffect(() => {
    if (preview) previewPanel.current?.focus();
  }, [preview]);

  async function run(operation: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch {
      setError(t('onboarding.importStep.failed'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function inspect(read: () => Promise<ImportAnalysis | null>, pastedLinks = false) {
    await run(async () => {
      setResult('');
      setPreview(null);
      setReplaceMatching(false);
      setSaveSession(true);
      const candidate = await read();
      if (!candidate) return;
      const existing = await Storage.get<TabGroup[]>('groups', { throwOnError: true }) ?? [];
      const prepared = prepareOnboardingFile(candidate, existing);
      if (pastedLinks && prepared.tabCount > 0) setShowPaste(false);
      setPreview(prepared);
      setHasSavedData(candidate.format === 'bluetab-backup' && (existing.length > 0 || await hasSavedImportData()));
    });
  }

  function importCounts(groups: number, tabs: number) {
    return {
      groups: t('components.backupStatus.importCounts.groups', { count: groups }),
      tabs: t('common.tabsCount', { count: tabs }),
    };
  }

  async function confirm() {
    if (!preview) return;
    await run(async () => {
      if (preview.format === 'bluetab-backup') {
        const restored = await restoreImportedBackup(preview, saveSession ? 'group' : 'none', {
          replaceMatching: hasSavedData && replaceMatching, restoreSettings: false,
        });
        setResult([formatBlueTabBackupImportSuccess(restored), formatBackupRestoreWarning(restored)].filter(Boolean).join(' '));
      } else {
        const imported = await appendImportedGroups(preview.groups ?? [], true);
        setResult(imported.tabCount
          ? t('onboarding.importStep.imported', importCounts(imported.groupCount, imported.tabCount))
          : t('onboarding.importStep.nothing'));
      }
      setPreview(null);
      setLinks('');
      setShowPaste(false);
    });
  }

  const counts = preview && importCounts(preview.groupCount, preview.tabCount);
  const backup = preview?.format === 'bluetab-backup';
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>
          {t('settings.backup.chooseFile')}
        </Button>
        <input ref={fileInput} type="file" accept={IMPORT_FILE_EXTENSIONS} hidden onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) {
            setShowPaste(false);
            void inspect(() => readImportFile(file, { existingGroups: [], duplicateHandling: 'allow', reportSkippedBookmarks: true }));
          }
        }} />
        <Button variant="outline" disabled={busy} aria-expanded={showPaste} aria-controls="onboarding-import-links" onClick={() => {
          setShowPaste(value => !value);
          setPreview(null);
          setError('');
          setResult('');
        }}>
          {t('onboarding.importStep.paste')}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => {
          setShowPaste(false);
          void inspect(async () => {
            try {
              const tree = await loadImportBookmarks();
              if (!tree) {
                setError(t('components.backupStatus.bookmarkPermissionRequired'));
                return null;
              }
              const groups = convertToTabGroups(tree, new Set(collectBookmarkFolderIds(tree)), 'separate', [], 'allow');
              return { ...summarizeImportGroups(groups), groups, format: 'bookmark-html', label: '', warnings: [], skippedDuplicates: [], skippedInvalidUrls: [] };
            } catch {
              setError(t('components.backupStatus.bookmarksUnavailable'));
              return null;
            }
          });
        }}>
          {t('settings.backup.browserBookmarks')}
        </Button>
      </div>
      {showPaste && (
        <div id="onboarding-import-links" className="space-y-2">
          <label htmlFor="onboarding-links" className="block text-muted-foreground">{t('onboarding.importStep.onePerLine')}</label>
          <textarea id="onboarding-links" rows={3} dir="auto" disabled={busy} value={links} onChange={event => {
            setLinks(event.target.value);
            setPreview(null);
          }} className="w-full rounded-md border border-border bg-background p-2 focus-visible:outline-2 focus-visible:outline-primary" />
          <Button variant="secondary" disabled={busy || !links.trim()} onClick={() => void inspect(async () => analyzeImportFile({
            fileName: '', content: links, fallbackGroupName: t('onboarding.importStep.linkGroup'),
            existingGroups: [], duplicateHandling: 'allow',
          }), true)}>{t('onboarding.importStep.preview')}</Button>
        </div>
      )}
      {busy && <p role="status">{t('onboarding.importStep.working')}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {result && <p role="status" className="rounded-md border border-border p-3">{result}</p>}
      {preview && counts && (
        <div ref={previewPanel} tabIndex={-1} aria-label={t('onboarding.importStep.previewLabel')} className="space-y-2 rounded-md border border-border p-3 focus-visible:outline-2 focus-visible:outline-primary">
          <div role="status">
            <p className="font-medium">{t('onboarding.importStep.found', counts)}</p>
            {preview.skippedDuplicates.length > 0 && <p>{t('components.backupStatus.skippedDuplicate', { count: preview.skippedDuplicates.length })}</p>}
            {preview.skippedInvalidUrls.length > 0 && <p>{t('components.backupStatus.skippedInvalid', { count: preview.skippedInvalidUrls.length })}</p>}
            {preview.format === 'unsupported' && <p>{preview.errorKey ? t(preview.errorKey) : t('onboarding.importStep.unreadable')}</p>}
            {preview.format !== 'unsupported' && !backup && !preview.tabCount && <p>{t('onboarding.importStep.nothing')}</p>}
          </div>
          {backup && (
            <>
              <p className="text-muted-foreground">{t('onboarding.importStep.keepSettings')}</p>
              {hasSavedData && <BackupReplacementChoice checked={replaceMatching} onChange={setReplaceMatching} disabled={busy} />}
              {preview.warnings.map(warning => <p key={warning}>{warning}</p>)}
              {preview.session && <label className="flex items-start gap-2">
                <input type="checkbox" checked={saveSession} disabled={busy} onChange={event => setSaveSession(event.target.checked)} className="mt-1 accent-primary" />
                {t('onboarding.importStep.saveSession', { tabs: preview.session.tabCount, windows: preview.session.windowCount })}
              </label>}
            </>
          )}
          {(backup || preview.tabCount > 0) && <Button disabled={busy} onClick={() => void confirm()}>{t('onboarding.importStep.confirm')}</Button>}
        </div>
      )}
    </div>
  );
}
