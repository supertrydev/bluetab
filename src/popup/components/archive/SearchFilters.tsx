import { useEffect, useId, useState } from 'react';
import { Search, SlidersHorizontal, X, Lock, Unlock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { addLocalDays, parseLocalDateKey, toLocalDateInputValue } from '@/utils/local-date';
import { isolateBidi } from '@/i18n/bidi';
import { field } from '@/lib/styles';
import { cn } from '@/lib/utils';
import type { ArchiveFilters } from '@/types/archive';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

interface SearchFiltersProps {
    filters: ArchiveFilters;
    onFiltersChange: (filters: ArchiveFilters) => void;
    totalArchives?: number;
    protectedCount?: number;
}

const defaultFilters: ArchiveFilters = { sortBy: 'date', sortOrder: 'desc' };
const sortLabels = {
    date: 'archive.search.archiveDate',
    name: 'archive.search.name',
    size: 'archive.search.size',
    accessCount: 'archive.search.accessCount',
} as const;
const selectClass = cn(field, 'h-10 w-full min-w-0 rounded-input px-3 text-sm');
// Neutral filter chips (supertry-ui Tag): colour is kept for actions and selection.
const chip = 'inline-flex h-6 items-center rounded-full bg-accent px-2.5 text-xs font-medium text-text-strong';
const quickFilters = [
    { label: 'archive.search.last7Days', days: 7 },
    { label: 'archive.search.last30Days', days: 30 },
    { label: 'archive.search.last90Days', days: 90 },
    { label: 'archive.search.thisYear', days: 365 },
] as const;

export function SearchFilters({
    filters,
    onFiltersChange,
    totalArchives = 0,
    protectedCount = 0
}: SearchFiltersProps) {
    const { t } = useTranslation();
    const filtersId = useId();
    const [searchTerm, setSearchTerm] = useState(filters.searchQuery ?? '');
    const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

    useEffect(() => setSearchTerm(filters.searchQuery ?? ''), [filters.searchQuery]);

    useEffect(() => {
        if (searchTerm === (filters.searchQuery ?? '')) return;
        const timeout = window.setTimeout(() => {
            onFiltersChange({ ...filters, searchQuery: searchTerm || undefined });
        }, 300);
        return () => window.clearTimeout(timeout);
    }, [filters, onFiltersChange, searchTerm]);

    const protectionStatus = filters.protectionStatus ?? 'all';
    const hasActiveFilters = Boolean(
        searchTerm || protectionStatus !== 'all' || filters.dateRange ||
        filters.sortBy !== defaultFilters.sortBy || filters.sortOrder !== defaultFilters.sortOrder
    );

    const protectionOptions: { value: NonNullable<ArchiveFilters['protectionStatus']>; label: string; Icon?: typeof Lock }[] = [
        { value: 'all', label: t('archive.search.all', { count: totalArchives }) },
        { value: 'protected', label: t('archive.search.protected', { count: protectedCount }), Icon: Lock },
        { value: 'unprotected', label: t('archive.search.open', { count: totalArchives - protectedCount }), Icon: Unlock },
    ];

    const setDateRange = (dateRange: ArchiveFilters['dateRange']) => {
        onFiltersChange({ ...filters, dateRange });
    };

    return (
        <div className="space-y-3">
            <div role="search" className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                    <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
                    <Input
                        type="search"
                        aria-label={t('common.search')}
                        placeholder={t('archive.search.placeholder')}
                        value={searchTerm}
                        onChange={event => setSearchTerm(event.target.value)}
                        className="ps-9"
                    />
                </div>
                <Button
                    type="button"
                    variant={showAdvancedFilters ? 'soft' : 'outline'}
                    size="icon"
                    className="shrink-0 border border-field hover:border-ring"
                    onClick={() => setShowAdvancedFilters(open => !open)}
                    aria-label={t('archive.search.advancedFilters')}
                    aria-expanded={showAdvancedFilters}
                    aria-controls={filtersId}
                    title={t('archive.search.advancedFilters')}
                >
                    <SlidersHorizontal aria-hidden="true" />
                </Button>
                {hasActiveFilters && (
                    <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="shrink-0 border-field hover:border-ring"
                        onClick={() => {
                            setSearchTerm('');
                            onFiltersChange(defaultFilters);
                        }}
                        aria-label={t('archive.search.clearAllFilters')}
                        title={t('archive.search.clearAllFilters')}
                    >
                        <X aria-hidden="true" />
                    </Button>
                )}
            </div>

            <div id={filtersId} hidden={!showAdvancedFilters} className="space-y-4 rounded-lg border border-border bg-bg-1 p-4">
                <div className="grid grid-cols-2 gap-3">
                    <label className="block min-w-0 space-y-1 text-xs font-medium text-text-strong">
                        <span>{t('archive.search.sortBy')}</span>
                        <select
                            value={filters.sortBy}
                            onChange={event => onFiltersChange({ ...filters, sortBy: event.target.value as ArchiveFilters['sortBy'] })}
                            className={selectClass}
                        >
                            {Object.entries(sortLabels).map(([value, label]) => (
                                <option key={value} value={value}>{t(label)}</option>
                            ))}
                        </select>
                    </label>
                    <label className="block min-w-0 space-y-1 text-xs font-medium text-text-strong">
                        <span>{t('archive.search.order')}</span>
                        <select
                            value={filters.sortOrder}
                            onChange={event => onFiltersChange({ ...filters, sortOrder: event.target.value as ArchiveFilters['sortOrder'] })}
                            className={selectClass}
                        >
                            <option value="desc">{t('archive.search.newestFirst')}</option>
                            <option value="asc">{t('archive.search.oldestFirst')}</option>
                        </select>
                    </label>
                </div>

                <fieldset>
                    <legend className="mb-2 text-xs font-medium text-text-strong">{t('archive.search.protectionStatus')}</legend>
                    <div className="flex flex-wrap gap-2">
                        {protectionOptions.map(({ value, label, Icon }) => (
                            <Button
                                key={value}
                                type="button"
                                variant={protectionStatus === value ? 'soft' : 'outline'}
                                size="sm"
                                className="border border-field hover:border-ring"
                                aria-pressed={protectionStatus === value}
                                onClick={() => onFiltersChange({ ...filters, protectionStatus: value })}
                            >
                                {Icon && <Icon aria-hidden="true" />}
                                {label}
                            </Button>
                        ))}
                    </div>
                </fieldset>

                <fieldset>
                    <legend className="mb-2 text-xs font-medium text-text-strong">{t('archive.search.archiveDateRange')}</legend>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="block min-w-0 space-y-1 text-xs text-text-muted">
                            <span aria-hidden="true">{t('archive.search.startDate')}</span>
                            <Input
                                type="date"
                                aria-label={t('archive.search.startDate')}
                                value={filters.dateRange?.start ? toLocalDateInputValue(filters.dateRange.start) : ''}
                                onChange={event => {
                                    const value = event.target.value;
                                    setDateRange(value ? {
                                        start: parseLocalDateKey(value).getTime(),
                                        end: filters.dateRange?.end ?? Date.now(),
                                    } : undefined);
                                }}
                                className="px-2 text-xs"
                                dir="ltr"
                            />
                        </label>
                        <label className="block min-w-0 space-y-1 text-xs text-text-muted">
                            <span aria-hidden="true">{t('archive.search.endDate')}</span>
                            <Input
                                type="date"
                                aria-label={t('archive.search.endDate')}
                                value={filters.dateRange?.end ? toLocalDateInputValue(filters.dateRange.end) : ''}
                                onChange={event => {
                                    const value = event.target.value;
                                    setDateRange(value ? {
                                        start: filters.dateRange?.start ?? 0,
                                        end: addLocalDays(parseLocalDateKey(value), 1).getTime() - 1,
                                    } : undefined);
                                }}
                                className="px-2 text-xs"
                                dir="ltr"
                            />
                        </label>
                    </div>
                    {filters.dateRange && (
                        <Button type="button" variant="link" size="sm" className="px-0" onClick={() => setDateRange(undefined)}>
                            {t('archive.search.clearDateRange')}
                        </Button>
                    )}
                </fieldset>

                <fieldset>
                    <legend className="mb-2 text-xs font-medium text-text-strong">{t('archive.search.quickFilters')}</legend>
                    <div className="flex flex-wrap gap-2">
                        {quickFilters.map(({ label, days }) => (
                            <Button
                                key={label}
                                type="button"
                                variant="outline"
                                size="sm"
                                className="border-field hover:border-ring"
                                onClick={() => {
                                    const end = Date.now();
                                    setDateRange({ start: end - days * 24 * 60 * 60 * 1000, end });
                                }}
                            >
                                {t(label)}
                            </Button>
                        ))}
                    </div>
                </fieldset>
            </div>

            {hasActiveFilters && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                    <span>{t('archive.search.activeFilters')}</span>
                    {searchTerm && (
                        <span className={cn(chip, 'max-w-full truncate')}>
                            {t('archive.search.activeSearch', { query: isolateBidi(searchTerm) })}
                        </span>
                    )}
                    {protectionStatus !== 'all' && (
                        <span className={chip}>
                            {protectionStatus === 'protected' ? t('archive.search.protectedOnly') : t('archive.search.unprotectedOnly')}
                        </span>
                    )}
                    {filters.dateRange && (
                        <span className={chip}>{t('archive.search.dateRangeSet')}</span>
                    )}
                    {filters.sortBy !== defaultFilters.sortBy && (
                        <span className={chip}>
                            {t(sortLabels[filters.sortBy])}
                        </span>
                    )}
                    {filters.sortOrder !== defaultFilters.sortOrder && (
                        <span className={chip}>{t('archive.search.oldestFirst')}</span>
                    )}
                </div>
            )}
        </div>
    );
}
