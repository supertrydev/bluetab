import type { Settings, ToolbarAction } from '@/types/models';

type ToolbarSettings = Pick<Settings, 'showSidePanelInManager' | 'toolbarAction'>;
export type ToolbarHandlers = Record<Exclude<ToolbarAction, 'sidePanel'>, (tab: chrome.tabs.Tab) => Promise<void>>;

export const TOOLBAR_ACTIONS = ['sidePanel', 'manager', 'saveWindow', 'brainDump', 'saveTab'] as const;

export function isToolbarAction(value: unknown): value is ToolbarAction {
    return TOOLBAR_ACTIONS.some((action) => action === value);
}

interface ToolbarPlatform {
    firefox: boolean;
    handlers: ToolbarHandlers;
    toggleSidebar: () => Promise<void> | undefined;
    setPanelBehavior: (enabled: boolean) => Promise<void> | undefined;
    readSettings: () => Promise<ToolbarSettings>;
    readFirefoxAction: () => ToolbarAction | undefined;
    rememberFirefoxAction: (action: ToolbarAction) => void;
    onClick: (listener: (tab: chrome.tabs.Tab) => void) => void;
    onSettingsChange: (listener: (settings: ToolbarSettings) => void) => void;
}

function reportError(error: unknown): void {
    console.error('[BlueTab] Toolbar action error:', error);
}

export function configureToolbarAction(platform: ToolbarPlatform): void {
    let action = platform.firefox ? platform.readFirefoxAction() ?? 'sidePanel' : 'sidePanel';
    let haveSettings = false;
    let panelBehavior: boolean | undefined;

    function applySettings(settings: ToolbarSettings): void {
        haveSettings = true;
        action = settings.showSidePanelInManager && isToolbarAction(settings.toolbarAction)
            ? settings.toolbarAction : 'sidePanel';
        if (platform.firefox) {
            platform.rememberFirefoxAction(action);
        } else {
            const openPanel = action === 'sidePanel';
            if (panelBehavior === openPanel) return;
            panelBehavior = openPanel;
            void platform.setPanelBehavior(openPanel)?.catch((error: unknown) => {
                if (panelBehavior === openPanel) panelBehavior = undefined;
                reportError(error);
            });
        }
    }

    function runAction(tab: chrome.tabs.Tab): void {
        // Firefox needs this call on the same stack as the user gesture.
        const result = action === 'sidePanel'
            ? (platform.firefox ? platform.toggleSidebar() : undefined)
            : platform.handlers[action](tab);
        void result?.catch(reportError);
    }

    platform.onSettingsChange(applySettings);
    platform.onClick((tab) => {
        if (platform.firefox || haveSettings) runAction(tab);
        else void ready.then(() => runAction(tab));
    });
    const ready = platform.readSettings().then((settings) => {
        if (!haveSettings) applySettings(settings);
    }).catch(reportError);
}
