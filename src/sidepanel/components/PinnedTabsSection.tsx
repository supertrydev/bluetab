import { memoryPageKey } from '@/utils/group-memory-storage';
import { useState } from 'react';
import { Pin, ChevronDown, ChevronRight, Plus, MoreHorizontal, Archive, Copy, Trash2, LayersPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../components/ui/collapsible';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '../../components/ui/dropdown-menu';
import { ConfirmModal } from '../../components/ConfirmModal';
import { TabItem } from './TabItem';
import type { BrowserTab } from '../hooks/useBrowserTabs';

interface PinnedTabsSectionProps {
    tabs: BrowserTab[];
    groupMemoryUrls?: Set<string>;
    selectedTabIds?: Set<number>;
    focusHighlightTabId?: number | null;
    isSelectionMode?: boolean;
    onTabClose: (tabId: number) => void;
    onTabActivate: (tabId: number) => void;
    onTabSelect?: (tabId: number) => void;
    onNewTab?: () => void;
    onSaveToBlueTab?: (tabs: BrowserTab[]) => void;
    onSaveToArchive?: (tabs: BrowserTab[]) => void;
    onCopyLinks?: (tabs: BrowserTab[]) => void;
    onDeleteAllTabs?: (tabIds: number[]) => void;
    onSaveTabToBlueTab?: (tab: BrowserTab) => void;
    showInactiveIndicator?: boolean;
    searchQuery?: string;
    isDndActive?: boolean;
    dropIndicatorTabId?: number | null;
    dropIndicatorPos?: 'above' | 'below' | null;
    onTabDragStart?: (e: React.DragEvent, tab: BrowserTab, containerId: string) => void;
    onTabDragEnd?: (e: React.DragEvent) => void;
    onTabDragOver?: (e: React.DragEvent, tab: BrowserTab, containerId: string) => void;
    onTabDrop?: (e: React.DragEvent, tab: BrowserTab, containerId: string) => void;
}

export function PinnedTabsSection({
    tabs,
    groupMemoryUrls,
    selectedTabIds,
    focusHighlightTabId = null,
    isSelectionMode = false,
    onTabClose,
    onTabActivate,
    onTabSelect,
    onNewTab,
    onSaveToBlueTab,
    onSaveToArchive,
    onCopyLinks,
    onDeleteAllTabs,
    onSaveTabToBlueTab,
    showInactiveIndicator = true,
    searchQuery,
    isDndActive = false,
    dropIndicatorTabId = null,
    dropIndicatorPos = null,
    onTabDragStart,
    onTabDragEnd,
    onTabDragOver,
    onTabDrop,
}: PinnedTabsSectionProps) {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(true);
    const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);

    if (tabs.length === 0) return null;

    return (
        <Collapsible open={isOpen} onOpenChange={setIsOpen}>
            <div className="rounded-lg border border-border bg-bg-1 overflow-hidden">
                {/* Header */}
                <div className="flex min-h-12 items-center gap-1.5 px-2 py-1 min-w-0">
                    <CollapsibleTrigger asChild>
                        <button className="flex h-7 w-7 items-center justify-center hover:bg-accent rounded-full transition-colors duration-150 flex-shrink-0">
                            {isOpen ? (
                                <ChevronDown className="w-4 h-4 text-text-muted" />
                            ) : (
                                <ChevronRight className="w-4 h-4 text-text-muted rtl:rotate-180" />
                            )}
                        </button>
                    </CollapsibleTrigger>

                    <Pin className="w-3.5 h-3.5 text-primary flex-shrink-0" />

                    <div className="flex-1 min-w-0 flex items-center gap-1.5">
                        <CollapsibleTrigger asChild>
                            <span className="text-sm font-medium text-text-strong truncate cursor-pointer">
                                {t('sidepanel.pinned.label')}
                            </span>
                        </CollapsibleTrigger>
                        <span className="text-xs text-text-muted tabular-nums flex-shrink-0">
                            {tabs.length}
                        </span>
                    </div>

                    {/* New tab button */}
                    {onNewTab && (
                        <button
                            onClick={onNewTab}
                            className="flex h-7 w-7 items-center justify-center hover:bg-accent rounded-full transition-colors duration-150 flex-shrink-0 text-text-muted hover:text-text-strong"
                            title={t('sidepanel.pinnedSection.newPinnedTab')}
                        >
                            <Plus className="w-4 h-4" />
                        </button>
                    )}

                    {/* Save to BlueTab button */}
                    {onSaveToBlueTab && (
                        <button
                            onClick={() => onSaveToBlueTab(tabs)}
                            className="flex h-7 w-7 items-center justify-center hover:bg-accent rounded-full transition-colors duration-150 flex-shrink-0 text-text-muted hover:text-text-strong"
                            title={t('sidepanel.browserGroup.saveToBlueTab')}
                        >
                            <LayersPlus className="w-4 h-4" />
                        </button>
                    )}

                    {/* 3-dot menu */}
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button className="flex h-7 w-7 items-center justify-center hover:bg-accent rounded-full transition-all duration-150 flex-shrink-0 text-text-muted hover:text-text-strong">
                                <MoreHorizontal className="w-4 h-4" />
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                            {onSaveToArchive && (
                                <DropdownMenuItem
                                    onClick={() => onSaveToArchive(tabs)}
                                    className="focus:bg-accent"
                                >
                                    <Archive className="w-4 h-4" />
                                    {t('sidepanel.browserGroup.saveToArchive')}
                                </DropdownMenuItem>
                            )}
                            {onCopyLinks && (
                                <DropdownMenuItem
                                    onClick={() => onCopyLinks(tabs)}
                                    className="focus:bg-accent"
                                >
                                    <Copy className="w-4 h-4" />
                                    {t('sidepanel.browserGroup.copyLinks')}
                                </DropdownMenuItem>
                            )}
                            {onDeleteAllTabs && (
                                <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                        onClick={() => setShowDeleteAllModal(true)}
                                        className="text-danger focus:text-danger focus:bg-danger-muted"
                                    >
                                        <Trash2 className="w-4 h-4" />
                                        {t('sidepanel.browserGroup.deleteAll')}
                                    </DropdownMenuItem>
                                </>
                            )}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>

                {/* Tabs */}
                <CollapsibleContent>
                    <div className="px-2 pb-2 space-y-0.5">
                        {tabs.map(tab => (
                            <TabItem
                                key={tab.id}
                                tab={tab}
                                containerId="pinned"
                                isInGroupMemory={groupMemoryUrls?.has(memoryPageKey(tab.url))}
                                isSelected={selectedTabIds?.has(tab.id)}
                                isFocusHighlighted={focusHighlightTabId === tab.id}
                                isSelectionMode={isSelectionMode}
                                isDndActive={isDndActive}
                                dropIndicator={dropIndicatorTabId === tab.id ? dropIndicatorPos : null}
                                onClose={onTabClose}
                                onActivate={onTabActivate}
                                onSelect={onTabSelect}
                                onSaveToBlueTab={onSaveTabToBlueTab}
                                searchQuery={searchQuery}
                                onDragStart={onTabDragStart}
                                onDragEnd={onTabDragEnd}
                                onDragOver={onTabDragOver}
                                onDrop={onTabDrop}
                                showInactiveIndicator={showInactiveIndicator}
                            />
                        ))}
                    </div>
                </CollapsibleContent>
            </div>

            {/* Delete All Confirmation Modal */}
            <ConfirmModal
                isOpen={showDeleteAllModal}
                title={t('sidepanel.pinnedSection.deleteAllTitle')}
                message={t('sidepanel.pinnedSection.deleteAllMessage', { count: tabs.length })}
                confirmText={t('common.delete')}
                cancelText={t('common.cancel')}
                onConfirm={() => {
                    onDeleteAllTabs?.(tabs.map(t => t.id));
                    setShowDeleteAllModal(false);
                }}
                onCancel={() => setShowDeleteAllModal(false)}
                type="danger"
            />
        </Collapsible>
    );
}
