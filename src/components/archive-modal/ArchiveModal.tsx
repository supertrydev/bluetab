import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArchivedGroup } from '@/types/archive';
import type { TabGroup, Tag } from '@/types/models';
import { isolateBidi } from '@/i18n/bidi';
import { ArchiveService } from '@/services/archive-service';
import { Storage } from '@/utils/storage';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { ArchiveViewModal } from '@/popup/components/archive/ArchiveViewModal';
import { ToastManager, Toaster } from '../Toast';
import { ArchiveHeader } from './ArchiveHeader';
import { ArchiveRestoreModal } from './ArchiveRestoreModal';
import { ArchiveDeleteModal } from './ArchiveDeleteModal';
import { ArchiveTimeline } from './ArchiveTimeline';
import { ARCHIVE_TIMELINE_TOASTER } from './ArchiveTimelineParts';
import type { ArchiveActionKind, ArchiveEntry } from './archive-timeline-data';

interface ArchiveModalProps {
    isOpen: boolean;
    onClose: () => void;
    returnFocus?: () => void;
    initialArchiveId?: string;
}

export function ArchiveModal({ isOpen, onClose, returnFocus, initialArchiveId }: ArchiveModalProps) {
    const { t } = useTranslation();
    const [data, setData] = useState<{ archives: ArchivedGroup[]; tags: Tag[] }>();
    const [refreshKey, setRefreshKey] = useState(0);
    const [action, setAction] = useState<{ kind: ArchiveActionKind; archive: ArchivedGroup } | null>(null);
    const [unlockedGroups, setUnlockedGroups] = useState(() => new Map<string, TabGroup>());
    const dialogRef = useRef<HTMLDivElement>(null);
    const actionTrigger = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
        if (!isOpen) {
            setData(undefined);
            setUnlockedGroups(new Map());
            setAction(null);
            return;
        }
        let active = true;
        void Promise.all([ArchiveService.getArchiveList(), Storage.get<Tag[]>('tags')]).then(([archives, tags]) => {
            if (active) setData({ archives, tags: tags ?? [] });
        });
        return () => { active = false; };
    }, [isOpen, refreshKey]);

    useEffect(() => {
        if (!isOpen || !data || !initialArchiveId) return;
        const archive = data.archives.find(item => item.id === initialArchiveId && !item.protection.passwordProtected);
        if (archive) setAction({ kind: 'view', archive });
    }, [isOpen, data, initialArchiveId]);

    const entries = useMemo<ArchiveEntry[]>(() => {
        if (!data) return [];
        const tagsById = new Map(data.tags.map(tag => [tag.id, tag]));
        return data.archives.map(archive => {
            const group = archive.protection.passwordProtected ? unlockedGroups.get(archive.id)
                : typeof archive.originalGroup === 'string' ? undefined : archive.originalGroup;
            const tagIds = new Set(group?.tags);
            for (const tab of group?.tabs ?? []) {
                for (const tagId of tab.tags ?? []) tagIds.add(tagId);
            }
            return { archive, group, tags: [...tagIds].flatMap(id => tagsById.get(id) ?? []) };
        });
    }, [data, unlockedGroups]);

    const openAction = (kind: ArchiveActionKind, archive: ArchivedGroup, trigger: HTMLButtonElement) => {
        actionTrigger.current = trigger;
        setAction({ kind, archive });
    };
    const closeAction = () => setAction(null);
    const returnActionFocus = () => {
        if (actionTrigger.current?.isConnected) actionTrigger.current.focus();
        else dialogRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    };

    const rememberUnlock = ({ id, originalGroup }: ArchivedGroup) => {
        if (typeof originalGroup === 'string') return;
        setUnlockedGroups(previous => new Map(previous).set(id, originalGroup));
        setRefreshKey(key => key + 1);
    };

    const removeArchive = async (id: string) => {
        const result = await ArchiveService.deleteArchive(id);
        if (!result.success) throw new Error(t('components.archive.deleteFailed'));

        setData(previous => previous && {
            ...previous,
            archives: previous.archives.filter(archive => archive.id !== id),
        });
        setUnlockedGroups(previous => {
            const next = new Map(previous);
            next.delete(id);
            return next;
        });
        actionTrigger.current = null;
        setRefreshKey(key => key + 1);
    };

    const restoreArchive = async (archive: ArchivedGroup, password?: string) => {
        const result = await ArchiveService.restoreArchive({
            archiveId: archive.id,
            ...(password !== undefined ? { password } : {}),
            removeAfterRestore: false,
        });
        if (!result.success || !result.restoredGroup) throw new Error(t('components.archive.restoreFailedSentence'));

        const { restoredGroup } = result;
        try {
            await Storage.atomicUpdate<TabGroup[]>('groups', current => {
                const groups = [...(current ?? [])];
                const index = groups.findIndex(group => group.id === restoredGroup.id);
                if (index >= 0) groups[index] = restoredGroup;
                else groups.push(restoredGroup);
                return groups;
            }, []);
        } catch {
            throw new Error(t('components.archive.restoreFailedSentence'));
        }
        await removeArchive(archive.id);
        ToastManager.getInstance().success(t('components.archive.restored', { name: isolateBidi(restoredGroup.name) }));
    };

    const viewing = action?.kind === 'view' ? action.archive : null;

    return (
        <>
            <Dialog open={isOpen} onOpenChange={open => { if (!open && !action) onClose(); }}>
                <DialogContent
                    ref={dialogRef}
                    className="flex h-[90vh] max-w-7xl flex-col gap-0 overflow-hidden bg-bg-0 p-0"
                    aria-describedby={undefined}
                    onCloseAutoFocus={returnFocus ? event => {
                        event.preventDefault();
                        returnFocus();
                    } : undefined}
                >
                    <Toaster id={ARCHIVE_TIMELINE_TOASTER} richColors />
                    <ArchiveHeader totalArchives={data?.archives.length} />
                    {data ? <ArchiveTimeline entries={entries} onAction={openAction} /> : (
                        <p role="status" className="p-4 text-sm text-text-muted">{t('archive.list.loading')}</p>
                    )}
                </DialogContent>
            </Dialog>

            <ArchiveViewModal
                isOpen={viewing !== null}
                onClose={closeAction}
                archive={viewing}
                unlockedGroup={viewing ? unlockedGroups.get(viewing.id) : undefined}
                onUnlock={rememberUnlock}
                returnFocus={returnActionFocus}
            />

            <ArchiveRestoreModal
                isOpen={action?.kind === 'restore'}
                onClose={closeAction}
                archive={action?.kind === 'restore' ? action.archive : null}
                onRestore={async password => {
                    if (action?.kind === 'restore') await restoreArchive(action.archive, password);
                }}
                returnFocus={returnActionFocus}
            />

            <ArchiveDeleteModal
                isOpen={action?.kind === 'delete'}
                onClose={closeAction}
                archive={action?.kind === 'delete' ? action.archive : null}
                onDelete={async () => {
                    if (action?.kind !== 'delete') return;
                    await removeArchive(action.archive.id);
                    ToastManager.getInstance().success(t('components.archive.deleteSuccess'));
                }}
                returnFocus={returnActionFocus}
            />
        </>
    );
}
