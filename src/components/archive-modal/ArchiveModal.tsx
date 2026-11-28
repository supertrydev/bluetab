import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArchivedGroup, ArchiveFilters } from '@/types/archive';
import type { TabGroup } from '@/types/models';
import { isolateBidi } from '@/i18n/bidi';
import { ArchiveService } from '@/services/archive-service';
import { Storage } from '@/utils/storage';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { ArchiveList } from '@/popup/components/archive/ArchiveList';
import { ArchiveViewModal } from '@/popup/components/archive/ArchiveViewModal';
import { SearchFilters } from '@/popup/components/archive/SearchFilters';
import { ToastManager } from '../Toast';
import { ArchiveHeader } from './ArchiveHeader';
import { ArchiveRestoreModal } from './ArchiveRestoreModal';
import { ArchiveDeleteModal } from './ArchiveDeleteModal';

interface ArchiveModalProps {
    isOpen: boolean;
    onClose: () => void;
    returnFocus?: () => void;
}

type ArchiveAction = {
    kind: 'view' | 'restore' | 'delete';
    archive: ArchivedGroup;
};

export function ArchiveModal({ isOpen, onClose, returnFocus }: ArchiveModalProps) {
    const { t } = useTranslation();
    const [filters, setFilters] = useState<ArchiveFilters>({ sortBy: 'date', sortOrder: 'desc' });
    const [stats, setStats] = useState<{ totalArchives: number; protectedArchives: number }>();
    const [refreshKey, setRefreshKey] = useState(0);
    const [action, setAction] = useState<ArchiveAction | null>(null);
    const filtersRef = useRef<HTMLDivElement>(null);
    const actionTrigger = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!isOpen) return;
        let active = true;
        void ArchiveService.getArchiveStats().then(next => {
            if (active) setStats(next);
        });
        return () => { active = false; };
    }, [isOpen, refreshKey]);

    const focusSearch = () => filtersRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();

    const openAction = (kind: ArchiveAction['kind'], archive: ArchivedGroup) => {
        actionTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setAction({ kind, archive });
    };

    const closeAction = () => setAction(null);
    const returnActionFocus = () => {
        if (actionTrigger.current?.isConnected) {
            actionTrigger.current.focus();
        } else {
            focusSearch();
        }
    };

    const refreshArchives = () => {
        actionTrigger.current = null;
        setRefreshKey(key => key + 1);
    };

    const performRestore = async (archive: ArchivedGroup, password?: string) => {
        const result = await ArchiveService.restoreArchive({
            archiveId: archive.id,
            ...(password !== undefined ? { password } : {}),
            removeAfterRestore: true
        });
        if (!result.success || !result.restoredGroup) {
            throw new Error(result.error || t('components.archive.restoreFailedSentence'));
        }

        const restoredGroup = result.restoredGroup;
        const groups = await Storage.get<TabGroup[]>('groups') ?? [];
        const existingIndex = groups.findIndex(group => group.id === restoredGroup.id);
        const updatedGroups = [...groups];
        if (existingIndex >= 0) {
            updatedGroups[existingIndex] = restoredGroup;
        } else {
            updatedGroups.push(restoredGroup);
        }
        await Storage.set('groups', updatedGroups);

        ToastManager.getInstance().success(t('components.archive.restored', { name: isolateBidi(restoredGroup.name) }));
        refreshArchives();
    };

    const handleArchiveRestore = async (archive: ArchivedGroup) => {
        if (archive.protection.passwordProtected) {
            openAction('restore', archive);
            return;
        }

        try {
            await performRestore(archive);
            focusSearch();
        } catch (error) {
            ToastManager.getInstance().error(t('components.archive.restoreFailedWithMessage', {
                message: (error as Error).message,
            }));
        }
    };

    const performDelete = async (archive: ArchivedGroup) => {
        const result = await ArchiveService.deleteArchive(archive.id);
        if (!result.success) {
            throw new Error(result.error || t('components.archive.deleteFailed'));
        }
        ToastManager.getInstance().success(t('components.archive.deleteSuccess'));
        refreshArchives();
    };

    return (
        <>
            <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
                <DialogContent
                    className="flex h-[min(48rem,90vh)] max-w-2xl flex-col gap-0 overflow-hidden bg-bg-0 p-0"
                    aria-describedby={undefined}
                    onCloseAutoFocus={returnFocus ? event => {
                        event.preventDefault();
                        returnFocus();
                    } : undefined}
                >
                    <ArchiveHeader totalArchives={stats?.totalArchives} />
                    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                        <div ref={filtersRef}>
                            <SearchFilters
                                filters={filters}
                                onFiltersChange={setFilters}
                                totalArchives={stats?.totalArchives}
                                protectedCount={stats?.protectedArchives}
                            />
                        </div>

                        <ArchiveList
                            onArchiveRestore={handleArchiveRestore}
                            onArchiveView={archive => openAction('view', archive)}
                            onArchiveDelete={archive => openAction('delete', archive)}
                            filters={filters}
                            onFiltersChange={setFilters}
                            refreshKey={refreshKey}
                        />
                    </div>
                </DialogContent>
            </Dialog>

            <ArchiveViewModal
                isOpen={action?.kind === 'view'}
                onClose={closeAction}
                archive={action?.kind === 'view' ? action.archive : null}
                returnFocus={returnActionFocus}
            />

            <ArchiveRestoreModal
                isOpen={action?.kind === 'restore'}
                onClose={closeAction}
                archive={action?.kind === 'restore' ? action.archive : null}
                onRestore={async password => {
                    if (action?.kind === 'restore') await performRestore(action.archive, password);
                }}
                returnFocus={returnActionFocus}
            />

            <ArchiveDeleteModal
                isOpen={action?.kind === 'delete'}
                onClose={closeAction}
                archive={action?.kind === 'delete' ? action.archive : null}
                onDelete={async () => {
                    if (action?.kind === 'delete') await performDelete(action.archive);
                }}
                returnFocus={returnActionFocus}
            />
        </>
    );
}
