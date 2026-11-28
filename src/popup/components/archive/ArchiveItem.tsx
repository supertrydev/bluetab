import { useRef } from 'react';
import { Lock, MoreHorizontal, RotateCcw, Eye, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDateTime } from '@/i18n/format';
import { isolateBidi } from '@/i18n/bidi';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ArchivedGroup } from '@/types/archive';

interface ArchiveItemProps {
    archive: ArchivedGroup;
    onRestore?: (archive: ArchivedGroup) => void;
    onView?: (archive: ArchivedGroup) => void;
    onDelete?: (archive: ArchivedGroup) => void;
}

const PREVIEW_TABS = 3;
/** Same placeholder as the group cards when a tab has no icon. */
export const FALLBACK_FAVICON =
    'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="gray"><circle cx="12" cy="12" r="10"/></svg>';

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return url;
    }
}

/**
 * One archive as a collection card (supertry-ui CollectionCard + ListRow):
 * title and facts in the header, the reason as a note, the first tabs as rows,
 * one primary action (Restore) and the rest in the "More" menu.
 */
export function ArchiveItem({ archive, onRestore, onView, onDelete }: ArchiveItemProps) {
    const { t } = useTranslation();
    const { metadata, protection, originalGroup } = archive;
    const group = typeof originalGroup === 'string' ? null : originalGroup;
    const locked = protection.passwordProtected;
    const groupName = group?.name ?? t('archive.item.protectedArchive');
    const tabs = locked ? [] : (group?.tabs ?? []);
    const hiddenTabs = tabs.length - PREVIEW_TABS;
    const hasMenu = Boolean(onView || onDelete);
    // Menu actions open dialogs that return focus to the element focused when
    // they opened, so focus the More button before running them.
    const menuTrigger = useRef<HTMLButtonElement>(null);
    const fromMenu = (run: (archive: ArchivedGroup) => void) => () => {
        // The menu keeps focus until it closes and then returns it to its
        // trigger; run after that so the dialog remembers the More button.
        window.setTimeout(() => {
            menuTrigger.current?.focus();
            run(archive);
        }, 0);
    };

    return (
        <article className="rounded-lg border border-border bg-bg-1">
            <header className="flex items-start gap-3 p-4">
                <div className="min-w-0 flex-1">
                    <h3 className="flex min-h-8 items-center gap-2 text-base font-semibold text-text-strong">
                        <span className="line-clamp-2 min-w-0 break-words"><bdi dir="auto">{groupName}</bdi></span>
                        {locked && (
                            <Lock
                                role="img"
                                aria-label={t('archive.item.passwordProtected')}
                                className="h-3.5 w-3.5 shrink-0 text-text-muted"
                            />
                        )}
                    </h3>
                    <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-text-muted">
                        <span title={t('archive.item.archiveDate')}>
                            <bdi dir="ltr">{formatDateTime(metadata.archivedDate)}</bdi>
                        </span>
                        {group && !locked && <span>{t('archive.item.tabsCount', { count: tabs.length })}</span>}
                        {metadata.restoredCount > 0 && (
                            <span>{t('archive.item.restoredCount', { count: metadata.restoredCount })}</span>
                        )}
                        {metadata.lastAccessed && (
                            <span>{t('archive.item.lastAccessed', { date: isolateBidi(formatDateTime(metadata.lastAccessed), 'ltr') })}</span>
                        )}
                    </p>
                    {metadata.archiveReason && (
                        <p className="mt-2.5 line-clamp-2 break-words text-sm text-text-muted">
                            <bdi dir="auto">{metadata.archiveReason}</bdi>
                        </p>
                    )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                    {onRestore && (
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            aria-haspopup={locked ? 'dialog' : undefined}
                            aria-label={t('archive.item.restoreArchive')}
                            title={t('archive.item.restoreArchive')}
                            onClick={event => {
                                event.currentTarget.focus();
                                onRestore(archive);
                            }}
                        >
                            <RotateCcw aria-hidden="true" />
                            {t('common.restore')}
                        </Button>
                    )}
                    {hasMenu && (
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    ref={menuTrigger}
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 text-text-muted"
                                    aria-label={t('common.more')}
                                    title={t('common.more')}
                                >
                                    <MoreHorizontal aria-hidden="true" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52">
                                {onView && (
                                    <DropdownMenuItem onSelect={fromMenu(onView)}>
                                        <Eye aria-hidden="true" className="text-text-muted" />
                                        {t('archive.item.viewArchive')}
                                    </DropdownMenuItem>
                                )}
                                {onView && onDelete && <DropdownMenuSeparator />}
                                {onDelete && (
                                    <DropdownMenuItem className="text-danger focus:text-danger" onSelect={fromMenu(onDelete)}>
                                        <Trash2 aria-hidden="true" />
                                        {t('archive.item.deleteArchive')}
                                    </DropdownMenuItem>
                                )}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </header>

            {tabs.length > 0 && (
                <ul className="flex flex-col gap-0.5 border-t border-border p-2">
                    {tabs.slice(0, PREVIEW_TABS).map((tab, index) => (
                        <li key={index} className="flex min-h-10 min-w-0 items-center gap-3 rounded-sm px-2.5 py-1.5">
                            <img
                                src={tab.favicon || FALLBACK_FAVICON}
                                alt=""
                                className="h-4 w-4 shrink-0 rounded-xs"
                                onError={event => { event.currentTarget.src = FALLBACK_FAVICON; }}
                            />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm text-text-strong" title={isolateBidi(tab.title)}>
                                    <bdi dir="auto">{tab.title}</bdi>
                                </span>
                                <span className="block truncate text-xs text-text-muted"><bdi dir="ltr">{hostOf(tab.url)}</bdi></span>
                            </span>
                        </li>
                    ))}
                    {hiddenTabs > 0 && (
                        <li>
                            {onView ? (
                                <Button
                                    type="button"
                                    variant="link"
                                    size="sm"
                                    className="px-2.5"
                                    aria-haspopup="dialog"
                                    onClick={() => onView(archive)}
                                >
                                    {t('archive.item.moreTabs', { count: hiddenTabs })}
                                </Button>
                            ) : (
                                <span className="block px-2.5 py-1.5 text-xs text-text-muted">
                                    {t('archive.item.moreTabs', { count: hiddenTabs })}
                                </span>
                            )}
                        </li>
                    )}
                </ul>
            )}
        </article>
    );
}
