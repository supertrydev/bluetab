import { useLayoutEffect, useRef, useState } from 'react';
import { Archive, ArrowDownUp, CalendarDays, Lock, Search, Tags, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useIsMobile } from '@/hooks/use-mobile';
import { compareLocalizedStrings, formatDate, formatNumber } from '@/i18n/format';
import { cn } from '@/lib/utils';
import { addLocalDays, parseLocalDateKey } from '@/utils/local-date';
import { normalizeForSearch } from '@/utils/search-text';
import { ArchiveDetails, ArchiveMenu, ArchiveTagBadges } from './ArchiveTimelineParts';
import { archiveSorts, matchesArchive, matchesDate, sortArchives, timeRanges, type ArchiveEntry, type ArchiveSort, type ArchiveTimelineActions } from './archive-timeline-data';

export function ArchiveTimeline({ entries, onAction }: { entries: ArchiveEntry[] } & ArchiveTimelineActions) {
    const { t } = useTranslation();
    const mobile = useIsMobile();
    const [search, setSearch] = useState('');
    const [period, setPeriod] = useState('');
    const [start, setStart] = useState('');
    const [end, setEnd] = useState('');
    const [protection, setProtection] = useState('');
    const [tagId, setTagId] = useState('');
    const [sort, setSort] = useState<ArchiveSort>('newest');
    const [selectedId, setSelectedId] = useState<string>();
    const list = useRef<HTMLDivElement>(null);
    const query = normalizeForSearch(search);
    const now = Date.now();
    const custom = period === 'custom';
    const from = period === 'year' ? +new Date(new Date(now).getFullYear(), 0, 1)
        : custom && start ? +parseLocalDateKey(start) : -Infinity;
    const until = custom && end ? +addLocalDays(parseLocalDateKey(end), 1) : Infinity;
    const tagMap = new Map(entries.flatMap(entry => entry.tags.map(tag => [tag.id, tag] as const)));
    const tags = [...tagMap.values()].sort((a, b) => compareLocalizedStrings(a.name, b.name));
    const protectedCount = entries.filter(entry => entry.archive.protection.passwordProtected).length;
    const filtered = entries.filter(entry => {
        const { metadata, protection: status } = entry.archive;
        if (protection && status.passwordProtected !== (protection === 'protected')) return false;
        if (tagId && !entry.tags.some(tag => tag.id === tagId)) return false;
        if (metadata.archivedDate < from || metadata.archivedDate >= until) return false;
        if (!custom && period !== 'year' && !matchesDate(entry, Number(period), now)) return false;
        return matchesArchive(entry, query);
    });
    const visible = sortArchives(filtered, sort);
    const selected = visible.find(({ archive }) => archive.id === selectedId) ?? (mobile ? undefined : visible[0]);
    const chronological = sort === 'newest' || sort === 'oldest';
    const months = new Map<number, ArchiveEntry[]>();
    for (const entry of visible) {
        const date = new Date(entry.archive.metadata.archivedDate);
        const month = chronological ? +new Date(date.getFullYear(), date.getMonth(), 1) : 0;
        const bucket = months.get(month);
        if (bucket) bucket.push(entry);
        else months.set(month, [entry]);
    }

    useLayoutEffect(() => {
        setSelectedId(undefined);
        if (list.current) list.current.scrollTop = 0;
    }, [query, period, start, end, protection, tagId, sort]);

    useLayoutEffect(() => {
        if (mobile && selectedId) list.current?.querySelector('[aria-expanded="true"]')?.parentElement?.scrollIntoView?.({ block: 'nearest' });
    }, [mobile, selectedId]);

    const clear = () => {
        setSearch('');
        setPeriod('');
        setStart('');
        setEnd('');
        setProtection('');
        setTagId('');
        setSort('newest');
    };
    const details = selected && <ArchiveDetails entry={selected} query={query} onAction={onAction} />;

    return (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
                <div role="search" className="relative min-w-0 basis-full sm:min-w-40 sm:flex-1">
                    <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-text-muted" />
                    <Input type="search" className="h-8 ps-9" value={search} onChange={event => setSearch(event.target.value)}
                        aria-label={t('archive.search.label')} placeholder={t('components.archive.searchPlaceholder')} />
                </div>
                <ArchiveMenu label={t('archive.search.archiveDateRange')} icon={CalendarDays} value={period} onChange={setPeriod}
                    options={[{ value: '', label: t('archive.search.allOptions') },
                        ...timeRanges.map(range => ({ value: String(range.days), label: t(range.label) })),
                        { value: 'year', label: t('archive.search.thisYear') },
                        { value: 'custom', label: t('archive.search.customDates') }]} />
                <ArchiveMenu label={t('archive.search.protectionStatus')} icon={Lock} value={protection} onChange={setProtection}
                    options={[
                        { value: '', label: t('archive.search.all', { count: entries.length }) },
                        { value: 'protected', label: t('archive.search.protected', { count: protectedCount }) },
                        { value: 'open', label: t('archive.search.open', { count: entries.length - protectedCount }) },
                    ]} />
                <ArchiveMenu label={t('archive.search.tags')} icon={Tags} value={tagId} onChange={setTagId}
                    options={[{ value: '', label: t('archive.search.allOptions') }, ...tags.map(tag => ({ value: tag.id, label: tag.name, color: tag.color }))]} />
                <div className="ms-auto">
                    <ArchiveMenu filter={false} label={t('archive.search.sortBy')} icon={ArrowDownUp} value={sort} onChange={setSort}
                        options={archiveSorts.map(option => ({ value: option.value, label: t(option.label) }))} />
                </div>
                {(search || period || protection || tagId || sort !== 'newest') && (
                    <Button type="button" size="icon" variant="ghost" className="size-8" onClick={clear}
                        title={t('archive.search.clearAllFilters')} aria-label={t('archive.search.clearAllFilters')}>
                        <X aria-hidden="true" />
                    </Button>
                )}
                {custom && (
                    <div className="flex basis-full flex-wrap gap-2">
                        <label className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                            {t('archive.search.startDate')}
                            <Input type="date" dir="ltr" value={start} max={end || undefined} className="h-8 w-auto px-2 text-xs"
                                onChange={event => setStart(event.target.value)} />
                        </label>
                        <label className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                            {t('archive.search.endDate')}
                            <Input type="date" dir="ltr" value={end} min={start || undefined} className="h-8 w-auto px-2 text-xs"
                                onChange={event => setEnd(event.target.value)} />
                        </label>
                    </div>
                )}
            </div>
            {!visible.length ? (
                <div className="p-3">
                    <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-bg-1 p-6 text-center">
                        <Archive aria-hidden="true" className="size-5 text-text-muted" />
                        <p className="text-sm font-medium text-text-strong">{t('archive.list.emptyTitle')}</p>
                    </div>
                </div>
            ) : (
                <div className={cn('min-h-0 flex-1', !mobile && 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
                    <div ref={list} className="h-full min-w-0 space-y-2 overflow-y-auto px-3 pb-3">
                        {[...months].map(([month, items]) => (
                            <section key={month}>
                                <h3 className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-bg-0 py-2 text-xs font-semibold text-text-strong">
                                    <bdi>{chronological ? formatDate(month, { month: 'long', year: 'numeric' }) : t('archive.list.groups')}</bdi>
                                    <span className="font-normal tabular-nums text-text-muted">{formatNumber(items.length)}</span>
                                </h3>
                                <ol className="ms-1 space-y-0.5 border-s border-border ps-3">
                                    {items.map(entry => {
                                        const { archive, group } = entry;
                                        const active = selected === entry;
                                        const name = group?.name ?? t('archive.item.protectedArchive');
                                        return (
                                            <li key={archive.id} className="relative scroll-mt-9">
                                                <span aria-hidden="true" className={cn('absolute -start-4 top-6 size-2 rounded-full ring-2 ring-bg-0',
                                                    active ? 'bg-primary' : 'bg-field')} />
                                                <button type="button" aria-pressed={mobile ? undefined : active} aria-expanded={mobile ? active : undefined}
                                                    className={cn(
                                                        'w-full space-y-0.5 rounded-sm border px-3 py-1.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                                        active ? 'border-primary/40 bg-primary-muted' : 'border-transparent hover:bg-accent'
                                                    )}
                                                    onClick={() => setSelectedId(mobile && active ? undefined : archive.id)}>
                                                    <span className="flex min-w-0 items-center gap-2">
                                                        {archive.protection.passwordProtected && <Lock className="size-3.5 shrink-0 text-text-muted" aria-label={t('archive.item.passwordProtected')} />}
                                                        <bdi className={cn('min-w-0 flex-1 text-sm font-medium text-text-strong', mobile && active ? 'break-words' : 'truncate')} title={name}>{name}</bdi>
                                                        {group && <span className="shrink-0 text-xs text-text-muted">{t('archive.item.tabCount', { count: group.tabs.length })}</span>}
                                                    </span>
                                                    <span className="flex min-h-5 min-w-0 items-center gap-2 text-xs text-text-muted">
                                                        <bdi className="shrink-0">{formatDate(archive.metadata.archivedDate, chronological ? { month: 'short', day: 'numeric' } : undefined)}</bdi>
                                                        <ArchiveTagBadges tags={entry.tags} limit={mobile && active ? undefined : 2} />
                                                    </span>
                                                </button>
                                                {mobile && active && details}
                                            </li>
                                        );
                                    })}
                                </ol>
                            </section>
                        ))}
                    </div>
                    {!mobile && details}
                </div>
            )}
        </div>
    );
}
