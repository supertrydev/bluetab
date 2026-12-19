import { savedAddressLinkHandlers } from '@/components/saved-address-feedback';
import { useEffect, useRef } from 'react';
import { ChevronDown, Globe, Lock, RotateCcw, Trash2, Unlock, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { formatDate, formatNumber } from '@/i18n/format';
import { cn } from '@/lib/utils';
import type { TabItem, Tag } from '@/types/models';
import { FALLBACK_FAVICON } from '@/utils/favicon';
import { extractDomain } from '@/utils/normalize';
import { matchingTabs, type ArchiveEntry, type ArchiveTimelineActions } from './archive-timeline-data';

export function ArchiveMenu<T extends string>({ label, icon: Icon, options, value, onChange, filter = true }: {
    label: string;
    filter?: boolean;
    icon: LucideIcon;
    options: { value: T; label: string; color?: string }[];
    value: T;
    onChange: (value: T) => void;
}) {
    const selected = options.find(option => option.value === value);
    const title = value && selected ? selected.label : label;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button type="button" variant={filter && value ? 'soft' : 'outline'} size="sm" aria-label={label} title={title}
                    className={cn('max-w-48 gap-1.5 px-2 sm:px-3', filter && 'max-sm:size-8')}>
                    <Icon aria-hidden="true" />
                    <bdi className={cn('truncate', filter && 'hidden sm:block')}>{title}</bdi>
                    {filter && <ChevronDown aria-hidden="true" className="hidden sm:block" />}
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={filter ? 'start' : 'end'} className="max-w-64">
                <DropdownMenuRadioGroup value={value} onValueChange={next => {
                    const option = options.find(item => item.value === next);
                    if (option) onChange(option.value);
                }}>
                    {options.map(option => (
                        <DropdownMenuRadioItem key={option.value} value={option.value}>
                            {option.color && <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: option.color }} />}
                            <bdi className="truncate">{option.label}</bdi>
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

export function ArchiveTagBadges({ tags, limit }: { tags: Tag[]; limit?: number }) {
    if (!tags.length) return null;
    const visible = limit ? tags.slice(0, limit) : tags;
    return (
        <span className={cn('flex min-w-0 items-center gap-1.5', !limit && 'flex-wrap')}>
            {visible.map(tag => (
                <span key={tag.id} title={tag.name}
                    className={cn('inline-flex min-w-0 max-w-full items-center rounded-full text-xs font-medium text-text-strong',
                        limit ? 'h-5 px-2' : 'h-6 px-2.5')}
                    style={{ backgroundColor: `color-mix(in srgb, ${tag.color} 25%, var(--chip-base, transparent))` }}>
                    <bdi className="truncate">{tag.name}</bdi>
                </span>
            ))}
            {tags.length > visible.length && <bdi className="shrink-0 text-xs text-text-muted">+{formatNumber(tags.length - visible.length)}</bdi>}
        </span>
    );
}

export const ARCHIVE_TIMELINE_TOASTER = 'archive-timeline';

function ArchiveTabLink({ tab }: { tab: TabItem }) {
    return (
        <a href={tab.url} target="_blank" rel="noopener noreferrer" title={tab.url}
            {...savedAddressLinkHandlers(tab.url, ARCHIVE_TIMELINE_TOASTER)}
            className="flex min-h-10 min-w-0 items-center gap-3 rounded-sm px-2.5 py-1.5 transition-colors duration-fast hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            {tab.favicon ? (
                <img src={tab.favicon} alt="" loading="lazy" className="size-4 shrink-0 rounded-xs" onError={event => {
                    if (event.currentTarget.src !== FALLBACK_FAVICON) event.currentTarget.src = FALLBACK_FAVICON;
                }} />
            ) : <Globe aria-hidden="true" className="size-4 shrink-0 rounded-xs text-text-muted" />}
            <span className="min-w-0 flex-1 lg:flex lg:items-center lg:gap-3">
                <span className="flex min-w-0 flex-1 text-sm font-medium text-text-strong"><bdi className="truncate">{tab.title || tab.url}</bdi></span>
                <span className="flex text-xs text-text-muted lg:max-w-40">
                    <bdi dir="ltr" className="truncate">{extractDomain(tab.url) || tab.url}</bdi>
                </span>
            </span>
        </a>
    );
}

export function ArchiveDetails({ entry, query, onAction }: {
    entry: ArchiveEntry;
    query: string;
} & ArchiveTimelineActions) {
    const { t } = useTranslation();
    const { archive, group, tags } = entry;
    const tabsRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (tabsRef.current) tabsRef.current.scrollTop = 0;
    }, [archive.id, query]);
    const matches = query ? matchingTabs(entry, query) : [];
    const tabs = matches.length ? matches : group?.tabs ?? [];

    return (
        <section aria-label={t('archive.item.viewArchive')} tabIndex={-1}
            className="flex min-h-0 min-w-0 flex-col overflow-y-auto border-border bg-bg-1 md:border-s">
            <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2">
                <div className="order-last flex basis-full flex-wrap items-center gap-2 text-xs text-text-muted max-md:hidden">
                    <bdi>{formatDate(archive.metadata.archivedDate)}</bdi>
                    {archive.protection.passwordProtected && (
                        <Badge variant="outline">
                            <Lock aria-hidden="true" className="size-3" /> {t('archive.item.passwordProtected')}
                        </Badge>
                    )}
                    <ArchiveTagBadges tags={tags} />
                </div>
                <h3 className="min-w-0 flex-1 basis-40 break-words text-base font-semibold text-text-strong max-md:hidden">
                    <bdi>{group?.name ?? t('archive.item.protectedArchive')}</bdi>
                </h3>
                <div className="flex flex-wrap gap-1">
                    {archive.protection.passwordProtected && !group && (
                        <Button type="button" size="sm" variant="primary" onClick={event => onAction('view', archive, event.currentTarget)}>
                            <Unlock aria-hidden="true" /> {t('archive.view.unlock')}
                        </Button>
                    )}
                    <Button type="button" size="sm" variant="soft" onClick={event => onAction('restore', archive, event.currentTarget)}>
                        <RotateCcw aria-hidden="true" /> {t('common.restore')}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" title={t('archive.item.deleteArchive')}
                        className="w-8 px-0 text-danger hover:text-danger" onClick={event => onAction('delete', archive, event.currentTarget)}>
                        <Trash2 aria-hidden="true" /> <span className="sr-only">{t('common.delete')}</span>
                    </Button>
                </div>
            </div>
            <div ref={tabsRef} className="min-h-0 space-y-2 overflow-y-auto px-2 py-2 max-md:max-h-64">
                {group ? (
                    <>
                        {archive.metadata.archiveReason && (
                            <p className="break-words px-2 text-sm text-text-muted">{t('archive.view.reason')} <bdi>{archive.metadata.archiveReason}</bdi></p>
                        )}
                        {group.notes && <p dir="auto" className="whitespace-pre-wrap break-words text-sm text-text-muted">{group.notes}</p>}
                        <h4 className="px-2 text-xs font-medium text-text-muted">{t('archive.view.tabsTitle', { count: tabs.length })}</h4>
                        <ul className="divide-y divide-border">
                            {tabs.map(tab => <li key={tab.id}><ArchiveTabLink tab={tab} /></li>)}
                        </ul>
                    </>
                ) : <p className="text-sm text-text-muted">{t('archive.view.encryptedDescription')}</p>}
            </div>
        </section>
    );
}
