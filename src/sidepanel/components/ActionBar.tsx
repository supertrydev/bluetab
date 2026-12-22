import { Fragment, useEffect, useState, useRef, type MouseEvent } from 'react';
import { Plus, Zap, Check, SquareMousePointer, LayersPlus, FileSliders, Loader2, Sparkles } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../components/ui/tooltip';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '../../components/ui/dropdown-menu';
import type { BrowserTab } from '../hooks/useBrowserTabs';
import type { BrowserGroup } from '../hooks/useBrowserGroups';
import { getGroupColor } from '../hooks/useBrowserGroups';
import { FlowStorageService } from '../../utils/flow-storage';
import { getAuthState } from '../../utils/auth-state';
import { cn } from '@/lib/utils';
import { minimumBrowserGroupTabs } from '@/platform/create-browser-tab-group';
import { useTranslation } from 'react-i18next';
import { useAINotice } from '@/components/ai/AINoticeDialog';
import { ProUpgradeModal } from '@/components/auth/ProUpgradeModal';
import { toast } from '@/components/Toast';
import { formatDateTime } from '@/i18n/format';
import { isolateBidi } from '@/i18n/bidi';

const actionButtonClass = 'flex-1 min-w-0 min-h-8 h-auto px-2 py-1 text-xs gap-1 whitespace-normal [overflow-wrap:anywhere] max-[340px]:flex-col max-[340px]:gap-0.5 max-[340px]:px-1';

interface ActionBarProps {
    selectedTabs: BrowserTab[];
    isSelectionMode: boolean;
    groups: BrowserGroup[];
    onToggleSelectionMode: () => void;
    onClearSelection: () => void;
    onNewGroup: () => void;
    onApplyFlow: () => void;
    onSaveToBlueTab: (tabs: BrowserTab[]) => void;
    onMoveToGroup: (tabIds: number[], groupId: number) => void;
}

export function ActionBar({
    selectedTabs,
    isSelectionMode,
    groups,
    onToggleSelectionMode,
    onClearSelection,
    onNewGroup,
    onApplyFlow,
    onSaveToBlueTab,
    onMoveToGroup
}: ActionBarProps) {
    const { t } = useTranslation();
    const [proFeature, setProFeature] = useState<'flow' | 'organize' | null>(null);
    const proTrigger = useRef<HTMLButtonElement | null>(null);
    const [organizing, setOrganizing] = useState(false);
    const organizeInProgress = useRef(false);
    const [inlineMessage, setInlineMessage] = useState<'noFlowRules' | 'organizeTooFew' | null>(null);
    const messageTimeout = useRef<ReturnType<typeof setTimeout>>();
    const { showNoticeOnce, noticeDialog } = useAINotice();

    useEffect(() => () => clearTimeout(messageTimeout.current), []);

    const showInlineMessage = (message: typeof inlineMessage) => {
        clearTimeout(messageTimeout.current);
        setInlineMessage(message);
        if (message) messageTimeout.current = setTimeout(() => setInlineMessage(null), 3000);
    };

    const handleFlowClick = async (event: MouseEvent<HTMLButtonElement>) => {
        const trigger = event.currentTarget;
        const authState = await getAuthState();
        if (!authState.isPro) {
            proTrigger.current = trigger;
            setProFeature('flow');
            return;
        }

        const settings = await FlowStorageService.getFlowSettings();
        if (!settings.enabled || !settings.rules.some(rule => rule.enabled)) {
            showInlineMessage('noFlowRules');
            return;
        }

        showInlineMessage(null);
        onApplyFlow();
    };

    const openOrganizeSignIn = () => {
        toast.info(t('sidepanel.actionBar.organizeSignIn'), {
            action: {
                label: t('auth.account.signIn'),
                onClick: () => { void chrome.tabs.create({ url: chrome.runtime.getURL('src/account/index.html') }); },
            },
        });
    };

    const handleOrganizeClick = async (event: MouseEvent<HTMLButtonElement>) => {
        const trigger = event.currentTarget;
        if (organizeInProgress.current) return;
        organizeInProgress.current = true;
        setOrganizing(true);
        showInlineMessage(null);
        let organizer: typeof import('../organize-open-tabs') | undefined;

        try {
            const auth = await getAuthState();
            if (!auth.isLoggedIn) {
                openOrganizeSignIn();
                return;
            }
            if (!auth.isPro) {
                proTrigger.current = trigger;
                setProFeature('organize');
                return;
            }

            organizer = await import('../organize-open-tabs');
            const result = await organizer.organizeOpenTabs(showNoticeOnce);
            if (result.status === 'too_few_tabs') {
                showInlineMessage('organizeTooFew');
                return;
            }
            if (result.skippedSmallGroups) toast.info(t('sidepanel.tabsPanel.operaGroupMinimum'));
            if (result.tabCount > 0) {
                toast.success(t('sidepanel.actionBar.organizeSuccess', {
                    tabs: t('sidepanel.actionBar.organizedTabs', { count: result.tabCount }),
                    groups: t('sidepanel.actionBar.organizedGroups', { count: result.groupCount }),
                }));
            } else if (!result.skippedSmallGroups) {
                toast.info(t('sidepanel.actionBar.organizeNoChanges'));
            }
        } catch (error) {
            if (organizer && error instanceof organizer.AIGroupOrganizerError) {
                switch (error.code) {
                    case 'auth_required':
                        openOrganizeSignIn();
                        return;
                    case 'not_pro':
                        setProFeature('organize');
                        return;
                    case 'allowance_exhausted':
                        toast.error(error.retryAt === undefined
                            ? t('sidepanel.actionBar.organizeAllowance')
                            : t('sidepanel.actionBar.organizeAllowanceRetry', {
                                time: isolateBidi(formatDateTime(error.retryAt)),
                            }));
                        return;
                    case 'rate_limited':
                        toast.error(t('sidepanel.actionBar.organizeRateLimited'));
                        return;
                    case 'network_error':
                        toast.error(t('sidepanel.actionBar.organizeNetwork'));
                        return;
                }
            }
            toast.error(t('sidepanel.actionBar.organizeFailed'));
        } finally {
            organizeInProgress.current = false;
            setOrganizing(false);
        }
    };

    const hasSelection = selectedTabs.length > 0;
    const newGroupLabel = hasSelection && selectedTabs.length < minimumBrowserGroupTabs()
        ? t('sidepanel.tabsPanel.operaGroupMinimum')
        : hasSelection
            ? t('sidepanel.actionBar.createGroupWithTabs', { count: selectedTabs.length })
            : t('sidepanel.actionBar.selectTabsFirst');
    const saveLabel = hasSelection
        ? t('sidepanel.actionBar.saveTabsToBlueTab', { count: selectedTabs.length })
        : t('sidepanel.actionBar.selectTabsFirst');
    const moveLabel = groups.length === 0
        ? t('sidepanel.actionBar.noGroupsToMoveTo')
        : hasSelection
            ? t('sidepanel.actionBar.moveToExistingGroup')
            : t('sidepanel.actionBar.selectTabsFirst');

    return (
        <TooltipProvider delayDuration={300}>
            <div className="flex gap-1.5 px-2 py-2">
                {/* Keys: without them React turns the round icon buttons into the wide ones,
                    and their size transition blows "Select" up for a moment. */}
                {isSelectionMode ? (
                    <Fragment key="selection">
                        {/* Selection info */}
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">
                                {t('sidepanel.actionBar.selectedCount', { count: selectedTabs.length })}
                            </span>
                            {hasSelection && (
                                <Button
                                    onClick={onClearSelection}
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 px-2 text-xs"
                                >
                                    {t('sidepanel.actionBar.clear')}
                                </Button>
                            )}
                        </div>

                        {/* New Group */}
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    onClick={onNewGroup}
                                    aria-label={newGroupLabel}
                                    size="sm"
                                    className="h-8 w-8 p-0"
                                    disabled={!hasSelection}
                                >
                                    <Plus className="w-3.5 h-3.5" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                {newGroupLabel}
                            </TooltipContent>
                        </Tooltip>

                        {/* Save to BlueTab */}
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    onClick={() => onSaveToBlueTab(selectedTabs)}
                                    aria-label={saveLabel}
                                    size="sm"
                                    className="h-8 w-8 p-0"
                                    disabled={!hasSelection}
                                >
                                    <LayersPlus className="w-3.5 h-3.5" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                {saveLabel}
                            </TooltipContent>
                        </Tooltip>

                        {/* Move to existing group */}
                        <DropdownMenu>
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <DropdownMenuTrigger asChild>
                                        <Button
                                            aria-label={moveLabel}
                                            size="sm"
                                            variant="secondary"
                                            className="h-8 w-8 p-0"
                                            disabled={!hasSelection || groups.length === 0}
                                        >
                                            <FileSliders className="w-3.5 h-3.5" />
                                        </Button>
                                    </DropdownMenuTrigger>
                                </TooltipTrigger>
                                <TooltipContent>
                                    {moveLabel}
                                </TooltipContent>
                            </Tooltip>
                            <DropdownMenuContent align="end" className="w-48 max-h-60 overflow-y-auto">
                                {groups.map(group => (
                                    <DropdownMenuItem
                                        key={group.id}
                                        onClick={() => {
                                            const tabIds = selectedTabs.map(t => t.id);
                                            onMoveToGroup(tabIds, group.id);
                                        }}
                                        className="flex items-center gap-2 focus:bg-accent"
                                    >
                                        <span
                                            className="w-3 h-3 rounded-full flex-shrink-0"
                                            style={{ backgroundColor: getGroupColor(group.color) }}
                                        />
                                        <span className="truncate"><bdi dir="auto">{group.title || t('sidepanel.actionBar.unnamedGroup')}</bdi></span>
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuContent>
                        </DropdownMenu>

                        {/* Done */}
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    onClick={onToggleSelectionMode}
                                    aria-label={t('sidepanel.actionBar.done')}
                                    size="sm"
                                    variant="secondary"
                                    className="h-8 w-8 p-0"
                                >
                                    <Check className="w-3.5 h-3.5" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t('sidepanel.actionBar.done')}</TooltipContent>
                        </Tooltip>
                    </Fragment>
                ) : (
                    <Fragment key="normal">
                        {/* Normal Mode */}
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    onClick={onToggleSelectionMode}
                                    size="sm"
                                    className={actionButtonClass}
                                >
                                    <SquareMousePointer className="w-3.5 h-3.5" />
                                    <span>{t('sidepanel.actionBar.select')}</span>
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                {t('sidepanel.actionBar.selectTabsToCreateGroup')}
                            </TooltipContent>
                        </Tooltip>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    onClick={handleFlowClick}
                                    size="sm"
                                    variant="secondary"
                                    className={cn(actionButtonClass, inlineMessage === 'noFlowRules' && 'text-warning border-warning/30')}
                                >
                                    <Zap aria-hidden="true" />
                                    <span>{t('sidepanel.actionBar.flow')}</span>
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                {t('sidepanel.actionBar.applyFlow')}
                            </TooltipContent>
                        </Tooltip>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    onClick={handleOrganizeClick}
                                    size="sm"
                                    variant="secondary"
                                    className={cn(actionButtonClass, inlineMessage === 'organizeTooFew' && 'text-warning border-warning/30')}
                                    disabled={organizing}
                                    aria-busy={organizing}
                                >
                                    {organizing ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Sparkles aria-hidden="true" />}
                                    <span>{t('sidepanel.actionBar.organize')}</span>
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                {t('sidepanel.actionBar.organizeTooltip')}
                            </TooltipContent>
                        </Tooltip>
                    </Fragment>
                )}
            </div>

            <div role="status" className={!isSelectionMode && inlineMessage
                ? 'px-2 pb-2 text-xs text-warning'
                : 'sr-only'}
            >
                {inlineMessage && t(`sidepanel.actionBar.${inlineMessage}`)}
            </div>
            <div className="sr-only" role="status">
                {organizing && t('sidepanel.actionBar.organizing')}
            </div>
            {noticeDialog}

            <ProUpgradeModal
                open={proFeature !== null}
                onClose={() => setProFeature(null)}
                onCloseAutoFocus={event => {
                    event.preventDefault();
                    proTrigger.current?.focus();
                }}
                description={t(proFeature === 'flow'
                    ? 'sidepanel.actionBar.proDescription1'
                    : 'sidepanel.actionBar.organizeProDescription')}
                secondaryAction={proFeature === 'flow' ? {
                    label: t('components.actionBar.viewFlow'),
                    run: () => {
                        setProFeature(null);
                        void chrome.tabs.create({ url: chrome.runtime.getURL('src/flow/index.html') });
                    },
                } : undefined}
            />
        </TooltipProvider>
    );
}
