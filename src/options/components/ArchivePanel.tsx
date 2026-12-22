import { useRef, useState } from 'react';
import { Archive } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ArchiveModal as CreateArchiveModal, ArchiveOptions } from '@/popup/components/modals/ArchiveModal';
import { ArchiveModal } from '@/components/archive-modal';
import { useModal } from '@/popup/components/modals/ModalWrapper';
import { Button } from '@/components/ui/button';
import { ToastManager } from '@/components/Toast';
import { Storage } from '@/utils/storage';
import type { TabGroup } from '@/types/models';

export interface UseArchivePanelOptions {
    groups: TabGroup[];
    setGroups: React.Dispatch<React.SetStateAction<TabGroup[]>>;
}

/**
 * Custom hook that owns all archive-related state and renders archive modals.
 * Returns action functions and JSX elements to be placed in the component tree.
 */
export function useArchivePanel({ groups, setGroups }: UseArchivePanelOptions) {
    const { t } = useTranslation();
    const [initialArchiveId, setInitialArchiveId] = useState(() => new URLSearchParams(location.search).get('archive'));
    const [isArchiveModalOpen, setIsArchiveModalOpen] = useState(initialArchiveId !== null);
    const [selectedGroupsForArchive, setSelectedGroupsForArchive] = useState<string[]>([]);
    const archiveModal = useModal();
    const archiveButton = useRef<HTMLButtonElement>(null);

    const handleArchiveGroup = async (options: ArchiveOptions) => {
        try {
            console.log('Archiving groups:', options);

            const { ArchiveService } = await import('@/services/archive-service');

            const groupsToArchive = groups.filter(g => options.groupIds.includes(g.id));

            const archiveResults = [];
            for (const group of groupsToArchive) {
                const archiveOptions = {
                    groupId: group.id,
                    reason: options.reason,
                    password: options.passwordProtected ? options.password : undefined,
                    passwordHint: options.passwordProtected ? options.passwordHint : undefined,
                };

                const result = await ArchiveService.createArchive(group, archiveOptions);
                archiveResults.push(result);

                if (!result.success) {
                    throw new Error(result.error || `Failed to archive group "${group.name}"`);
                }
            }

            const updatedGroups = groups.filter(g => !options.groupIds.includes(g.id));
            await Storage.set('groups', updatedGroups);
            setGroups(updatedGroups);

            const warnings = archiveResults.flatMap(r => r.warnings || []);
            ToastManager.getInstance().success(
                warnings.length > 0
                    ? t('options.archivePanel.archivedWithWarnings', { count: options.groupIds.length, warningsCount: warnings.length })
                    : t('options.archivePanel.archived', { count: options.groupIds.length })
            );

            archiveModal.closeModal();
            setSelectedGroupsForArchive([]);

            if (warnings.length > 0) {
                console.warn('Archive warnings:', warnings);
            }
        } catch (error) {
            console.error('Failed to archive group:', error);
            ToastManager.getInstance().error(t('options.archivePanel.archiveFailed', { message: (error as Error).message }));
            throw error;
        }
    };

    const openArchiveForGroups = (groupIds: string[]) => {
        setSelectedGroupsForArchive(groupIds);
        archiveModal.openModal();
    };

    const openArchiveBrowser = () => {
        setIsArchiveModalOpen(true);
    };

    const ArchiveBrowserModal = (
        <ArchiveModal
            isOpen={isArchiveModalOpen}
            onClose={() => { setInitialArchiveId(null); setIsArchiveModalOpen(false); }}
            initialArchiveId={initialArchiveId || undefined}
            returnFocus={() => archiveButton.current?.focus()}
        />
    );

    const CreateArchiveModalElement = (
        <CreateArchiveModal
            isOpen={archiveModal.isOpen}
            onClose={archiveModal.closeModal}
            onArchive={handleArchiveGroup}
            groups={groups}
            selectedGroupIds={selectedGroupsForArchive}
        />
    );

    const ArchiveButton = (
        <Button
            ref={archiveButton}
            type="button"
            variant="secondary"
            size="icon"
            onClick={openArchiveBrowser}
            className="size-8 shrink-0 hover:border-ring"
            aria-haspopup="dialog"
            aria-label={t('options.archivePanel.openArchives')}
            title={t('options.archivePanel.openArchives')}
        >
            <Archive aria-hidden="true" />
        </Button>
    );

    return {
        ArchiveBrowserModal,
        CreateArchiveModalElement,
        ArchiveButton,
        openArchiveForGroups,
        openArchiveBrowser,
    };
}
