import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useDirection } from '@radix-ui/react-direction';
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ManagerWidthContext } from '@/hooks/manager-width';
import { useBrainDumpFocusRequest } from '@/sidepanel/hooks/useBrainDumpFocusRequest';
import type { Settings } from '@/types/models';
import { Storage } from '@/utils/storage';

const LAYOUT_KEY = 'bluetab.managerSidePanelLayout';
const MIN_WIDTH = 320;
const MAX_WIDTH = 620;
const DEFAULT_WIDTH = 392;

function clampWidth(width: number): number {
    return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)));
}

function readLayout(): { collapsed: boolean; width: number } {
    try {
        const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}');
        return {
            collapsed: saved?.collapsed === true,
            width: Number.isFinite(saved?.width) ? clampWidth(saved.width) : DEFAULT_WIDTH,
        };
    } catch {
        return { collapsed: false, width: DEFAULT_WIDTH };
    }
}

export function ManagerSidePanel({ enabled: enabledProp, children }: { enabled?: boolean; children: ReactNode }) {
    const { t } = useTranslation();
    const direction = useDirection();
    const panelId = useId();
    const [layout, setLayout] = useState(readLayout);
    const [storedEnabled, setStoredEnabled] = useState(false);
    const setting = enabledProp ?? storedEnabled;
    const focusRequest = useBrainDumpFocusRequest('manager');
    const [closedRequest, setClosedRequest] = useState<number>();
    // A note sent to this tab shows the panel even when the setting is off, until it is closed.
    const temporary = !setting && focusRequest !== undefined && focusRequest.requestedAt !== closedRequest;
    const enabled = setting || temporary;
    const contentRef = useRef<HTMLDivElement>(null);
    const [contentWidth, setContentWidth] = useState<number>();
    const drag = useRef<{ x: number; width: number } | null>(null);
    const layoutRef = useRef(layout);
    const { collapsed, width } = layout;
    const frameUrl = enabled ? chrome.runtime.getURL('src/sidepanel/index.html?embedded=manager') : undefined;
    const Icon = direction === 'rtl'
        ? (collapsed ? PanelLeftOpen : PanelLeftClose)
        : (collapsed ? PanelRightOpen : PanelRightClose);
    const toggleLabel = t(collapsed ? 'options.manager.expandSidePanel' : 'options.manager.collapseSidePanel');

    useEffect(() => {
        if (enabledProp !== undefined) return;

        let acceptInitialValue = true;
        function onChanged(changes: Record<string, chrome.storage.StorageChange>, area: string) {
            if (area !== 'local' || !changes.settings) return;
            acceptInitialValue = false;
            setStoredEnabled(changes.settings.newValue?.showSidePanelInManager === true);
        }

        chrome.storage.onChanged.addListener(onChanged);
        void Storage.get<Settings>('settings').then(settings => {
            if (acceptInitialValue) setStoredEnabled(settings?.showSidePanelInManager === true);
        });
        return () => {
            acceptInitialValue = false;
            chrome.storage.onChanged.removeListener(onChanged);
        };
    }, [enabledProp]);

    useLayoutEffect(() => {
        const content = contentRef.current;
        if (!enabled || !content || typeof ResizeObserver === 'undefined') return;

        setContentWidth(content.getBoundingClientRect().width);
        const observer = new ResizeObserver(([entry]) => setContentWidth(entry.contentRect.width));
        observer.observe(content);
        return () => observer.disconnect();
    }, [enabled]);

    const update = useCallback((next: typeof layout, persist = true) => {
        layoutRef.current = next;
        setLayout(next);
        if (persist) localStorage.setItem(LAYOUT_KEY, JSON.stringify(next));
    }, []);

    useEffect(() => {
        if (focusRequest && layoutRef.current.collapsed) {
            update({ ...layoutRef.current, collapsed: false }, setting);
        }
    }, [focusRequest, setting, update]);

    return (
        <div
            className={enabled ? 'manager-side-panel-layout' : undefined}
            dir={direction}
            data-panel-collapsed={enabled ? collapsed : undefined}
            style={enabled ? { '--manager-panel-width': `${width}px` } as CSSProperties : undefined}
        >
            <div ref={contentRef} className="manager-side-panel-content min-w-0">
                <div className="manager-side-panel-scroll">
                    <ManagerWidthContext.Provider value={enabled ? contentWidth : undefined}>
                        {children}
                    </ManagerWidthContext.Provider>
                </div>
            </div>
            {enabled && (
                <aside
                    className="manager-side-panel bg-background"
                    data-collapsed={collapsed}
                    aria-label={t('settingsTabs.sidePanel')}
                >
                    <div className="flex h-16 shrink-0 items-center border-b border-border-glass bg-glass-bg px-1 backdrop-blur-md">
                        <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-expanded={!collapsed}
                            aria-controls={panelId}
                            aria-label={toggleLabel}
                            title={toggleLabel}
                            onClick={() => temporary ? setClosedRequest(focusRequest.requestedAt) : update({ ...layout, collapsed: !collapsed })}
                        >
                            <Icon aria-hidden="true" />
                        </Button>
                    </div>
                    {!collapsed && (
                        <div
                            role="separator"
                            aria-label={t('options.manager.resizeSidePanel')}
                            aria-controls={panelId}
                            aria-orientation="vertical"
                            aria-valuemin={MIN_WIDTH}
                            aria-valuemax={MAX_WIDTH}
                            aria-valuenow={width}
                            tabIndex={0}
                            className="manager-side-panel-resize touch-none cursor-col-resize focus-visible:bg-primary"
                            onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                drag.current = { x: event.clientX, width: event.currentTarget.parentElement?.clientWidth || width };
                                event.currentTarget.setPointerCapture(event.pointerId);
                            }}
                            onPointerMove={(event) => {
                                if (!drag.current) return;
                                const delta = event.clientX - drag.current.x;
                                update({ collapsed, width: clampWidth(drag.current.width + (direction === 'rtl' ? delta : -delta)) }, false);
                            }}
                            onLostPointerCapture={() => {
                                if (!drag.current) return;
                                drag.current = null;
                                update(layoutRef.current);
                            }}
                            onKeyDown={(event) => {
                                const grow = direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
                                const shrink = direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
                                const next = {
                                    [grow]: width + 16, [shrink]: width - 16, Home: MIN_WIDTH, End: MAX_WIDTH,
                                }[event.key];
                                if (next === undefined) return;
                                event.preventDefault();
                                update({ collapsed, width: clampWidth(next) });
                            }}
                        />
                    )}
                    <iframe
                        id={panelId}
                        hidden={collapsed}
                        className="min-h-0 w-full flex-1 border-0"
                        src={frameUrl}
                        title={t('settingsTabs.sidePanel')}
                    />
                </aside>
            )}
        </div>
    );
}
