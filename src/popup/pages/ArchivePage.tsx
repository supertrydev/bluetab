import { useEffect, useState, useRef } from 'react';
import { Archive, ArrowLeft, Plus, Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getLocaleTag } from '@/i18n';
import { formatNumber } from '@/i18n/format';
import { Button } from '@/components/ui/button';
import { ArchiveService } from '@/services/archive-service';
import type { ArchiveFilters, ArchivedGroup } from '@/types/archive';
import { ArchiveList } from '../components/archive/ArchiveList';
import { ArchiveViewModal } from '../components/archive/ArchiveViewModal';
import { SearchFilters } from '../components/archive/SearchFilters';

interface ArchivePageProps {
    onBack: () => void;
}

function formatFileSize(bytes: number) {
    const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];
    const power = bytes > 0 ? Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))) : 0;
    return new Intl.NumberFormat(getLocaleTag(), {
        style: 'unit',
        unit: units[power],
        maximumFractionDigits: 1,
    }).format(bytes / 1024 ** power);
}

export function ArchivePage({ onBack }: ArchivePageProps) {
    const { t } = useTranslation();
    const [filters, setFilters] = useState<ArchiveFilters>({ sortBy: 'date', sortOrder: 'desc' });
    const [stats, setStats] = useState<Pick<Awaited<ReturnType<typeof ArchiveService.getArchiveStats>>,
        'totalArchives' | 'protectedArchives' | 'totalSizeBytes'>>();
    const [selectedArchive, setSelectedArchive] = useState<ArchivedGroup | null>(null);
    const viewTrigger = useRef<HTMLElement | null>(null);

    useEffect(() => {
        let active = true;
        void ArchiveService.getArchiveStats().then(next => {
            if (active) setStats(next);
        });
        return () => { active = false; };
    }, []);

    const handleArchiveView = (archive: ArchivedGroup) => {
        viewTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setSelectedArchive(archive);
    };

    return (
        <div className="min-h-full bg-bg-0">
            <header className="sticky top-0 z-10 flex min-h-16 flex-wrap items-center gap-2 border-b border-border-glass bg-glass-bg px-4 py-2 backdrop-blur-md">
                <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={onBack}
                    aria-label={t('archive.page.backToGroups')}
                    title={t('archive.page.backToGroups')}
                >
                    <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
                </Button>
                <Archive aria-hidden="true" className="h-5 w-5 shrink-0 text-primary" />
                <h1 className="text-lg font-semibold text-text-strong">{t('archive.page.title')}</h1>
                <div className="ms-auto flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        className="border border-field hover:border-ring hover:bg-primary-active"
                        onClick={() => { window.location.href = chrome.runtime.getURL('src/options/index.html'); }}
                    >
                        <Plus aria-hidden="true" />
                        {t('archive.page.newArchive')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="border-field hover:border-ring"
                        onClick={() => { window.location.href = chrome.runtime.getURL('src/options/index.html#settings'); }}
                    >
                        <Settings aria-hidden="true" />
                        {t('archive.page.settings')}
                    </Button>
                </div>
            </header>

            <div className="mx-auto max-w-3xl space-y-4 p-4">
                {stats && (
                    <dl className="grid grid-cols-3 gap-2">
                        {[
                            { label: t('archive.page.totalArchives'), value: formatNumber(stats.totalArchives) },
                            { label: t('archive.page.protected'), value: formatNumber(stats.protectedArchives) },
                            { label: t('archive.page.storageUsed'), value: formatFileSize(stats.totalSizeBytes) },
                        ].map(({ label, value }) => (
                            <div key={label} className="min-w-0 rounded-lg border border-border bg-bg-1 p-3">
                                <dt className="break-words text-xs text-text-muted">{label}</dt>
                                <dd className="break-words text-lg font-semibold tabular-nums text-text-strong"><bdi>{value}</bdi></dd>
                            </div>
                        ))}
                    </dl>
                )}

                <SearchFilters
                    filters={filters}
                    onFiltersChange={setFilters}
                    totalArchives={stats?.totalArchives}
                    protectedCount={stats?.protectedArchives}
                />
                <ArchiveList
                    onArchiveView={handleArchiveView}
                    filters={filters}
                    onFiltersChange={setFilters}
                />
            </div>

            <ArchiveViewModal
                isOpen={selectedArchive !== null}
                onClose={() => setSelectedArchive(null)}
                archive={selectedArchive}
                returnFocus={() => viewTrigger.current?.focus()}
            />
        </div>
    );
}
