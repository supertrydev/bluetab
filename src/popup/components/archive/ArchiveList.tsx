import { useEffect, useState } from 'react';
import { Loader2, Archive, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ArchivedGroup, ArchiveFilters } from '@/types/archive';
import { ArchiveService } from '@/services/archive-service';
import { Button } from '@/components/ui/button';
import { ArchiveItem } from './ArchiveItem';

interface ArchiveListProps {
    onArchiveRestore?: (archive: ArchivedGroup) => void;
    onArchiveView?: (archive: ArchivedGroup) => void;
    onArchiveDelete?: (archive: ArchivedGroup) => void;
    filters: ArchiveFilters;
    onFiltersChange: (filters: ArchiveFilters) => void;
    refreshKey?: number;
}

const itemsPerPage = 10;

export function ArchiveList({
    onArchiveRestore,
    onArchiveView,
    onArchiveDelete,
    filters,
    onFiltersChange,
    refreshKey
}: ArchiveListProps) {
    const { t } = useTranslation();
    const [archives, setArchives] = useState<ArchivedGroup[] | null>(null);
    const [loading, setLoading] = useState(true);
    const [currentPage, setCurrentPage] = useState(1);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setCurrentPage(1);
        void ArchiveService.getArchiveList(filters).then(result => {
            if (active) setArchives(result);
        }).catch(error => {
            console.error('Failed to load archives:', error);
            if (active) setArchives([]);
        }).finally(() => {
            if (active) setLoading(false);
        });
        return () => { active = false; };
    }, [filters, refreshKey]);

    if (archives === null || (loading && archives.length === 0)) {
        return (
            <div role="status" className="flex items-center justify-center gap-2 px-6 py-12 text-sm text-text-muted">
                <Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />
                {t('archive.list.loading')}
            </div>
        );
    }

    if (archives.length === 0) {
        const isFiltered = Boolean(filters.dateRange || (filters.protectionStatus && filters.protectionStatus !== 'all'));

        return (
            <div className="flex w-full flex-col items-center px-6 py-12 text-center">
                <Archive aria-hidden="true" className="mb-3 h-6 w-6 text-text-muted" />
                <h3 className="max-w-full break-words text-base font-semibold text-text-strong">{t('archive.list.emptyTitle')}</h3>
                {(filters.searchQuery || !isFiltered) && (
                    <p className="mt-1 max-w-sm text-sm text-text-muted">
                        {t(filters.searchQuery ? 'archive.list.emptySearch' : 'archive.list.emptyDefault')}
                    </p>
                )}
                {filters.searchQuery && (
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onFiltersChange({ ...filters, searchQuery: undefined })}
                        className="mt-5"
                    >
                        {t('archive.list.clearSearch')}
                    </Button>
                )}
            </div>
        );
    }

    const totalPages = Math.ceil(archives.length / itemsPerPage);
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;

    return (
        <div aria-busy={loading}>
            <ul className="space-y-3">
                {archives.slice(startIndex, endIndex).map(archive => (
                    <li key={archive.id}>
                        <ArchiveItem
                            archive={archive}
                            onRestore={onArchiveRestore}
                            onView={onArchiveView}
                            onDelete={onArchiveDelete}
                        />
                    </li>
                ))}
            </ul>

            {totalPages > 1 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-text-muted" role="status">
                        {t('archive.list.showing', {
                            start: startIndex + 1,
                            end: Math.min(endIndex, archives.length),
                            total: archives.length,
                        })}
                    </span>
                    <div className="flex items-center gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8 border-field hover:border-ring"
                            aria-label={t('onboarding.back')}
                            onClick={() => setCurrentPage(page => page - 1)}
                            disabled={currentPage === 1}
                        >
                            <ChevronLeft aria-hidden="true" className="rtl:rotate-180" />
                        </Button>
                        <span dir="ltr" className="text-xs tabular-nums text-text-strong">
                            {currentPage} / {totalPages}
                        </span>
                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8 border-field hover:border-ring"
                            aria-label={t('onboarding.next')}
                            onClick={() => setCurrentPage(page => page + 1)}
                            disabled={currentPage === totalPages}
                        >
                            <ChevronRight aria-hidden="true" className="rtl:rotate-180" />
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
