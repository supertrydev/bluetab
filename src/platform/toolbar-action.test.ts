import { configureToolbarAction } from './toolbar-action';
import type { ToolbarAction } from '@/types/models';

const choices = ['sidePanel', 'manager', 'saveWindow', 'brainDump', 'saveTab'] as const;

describe.each([false, true])('toolbar actions (Firefox=%s)', (firefox) => {
    const tab = { id: 7, windowId: 2 } as chrome.tabs.Tab;
    const handlers = { manager: jest.fn(), saveWindow: jest.fn(), brainDump: jest.fn(), saveTab: jest.fn() };
    const toggleSidebar = jest.fn();
    const setPanelBehavior = jest.fn();
    const readSettings = jest.fn();
    const readFirefoxAction = jest.fn();
    const rememberFirefoxAction = jest.fn();
    let click: (tab: chrome.tabs.Tab) => void;
    let update: (settings: { showSidePanelInManager?: boolean; toolbarAction?: ToolbarAction }) => void;

    async function configure(settings: { showSidePanelInManager?: boolean; toolbarAction?: ToolbarAction }) {
        readSettings.mockResolvedValue(settings);
        configureToolbarAction({
            firefox, handlers, toggleSidebar, setPanelBehavior, readSettings,
            readFirefoxAction, rememberFirefoxAction,
            onClick: (listener) => { click = listener; },
            onSettingsChange: (listener) => { update = listener; },
        });
        await Promise.resolve();
    }

    beforeEach(() => {
        jest.resetAllMocks();
        for (const handler of Object.values(handlers)) handler.mockResolvedValue(undefined);
        toggleSidebar.mockResolvedValue(undefined);
        setPanelBehavior.mockResolvedValue(undefined);
    });

    it.each(choices)('dispatches %s when the panel is enabled', async (choice) => {
        await configure({ showSidePanelInManager: true, toolbarAction: choice });
        click(tab);
        if (firefox) {
            expect(setPanelBehavior).not.toHaveBeenCalled();
            expect(rememberFirefoxAction).toHaveBeenCalledWith(choice);
            expect(toggleSidebar).toHaveBeenCalledTimes(choice === 'sidePanel' ? 1 : 0);
        } else {
            expect(setPanelBehavior).toHaveBeenLastCalledWith(choice === 'sidePanel');
        }
        for (const [name, handler] of Object.entries(handlers)) {
            expect(handler).toHaveBeenCalledTimes(name === choice ? 1 : 0);
            if (name === choice) expect(handler).toHaveBeenCalledWith(tab);
        }
    });

    it('restores the browser panel when the manager panel is switched off', async () => {
        await configure({ showSidePanelInManager: true, toolbarAction: 'saveTab' });
        update({ showSidePanelInManager: false, toolbarAction: 'saveTab' });
        click(tab);
        expect(handlers.saveTab).not.toHaveBeenCalled();
        if (firefox) expect(toggleSidebar).toHaveBeenCalledTimes(1);
        else expect(setPanelBehavior).toHaveBeenLastCalledWith(true);
    });

    it('keeps the browser panel for legacy settings', async () => {
        await configure({});
        click(tab);
        if (firefox) expect(toggleSidebar).toHaveBeenCalledTimes(1);
        else expect(setPanelBehavior).toHaveBeenLastCalledWith(true);
    });

    if (firefox) {
        it('dispatches immediately after the event page wakes', async () => {
            readFirefoxAction.mockReturnValue('brainDump');
            const ready = configure({ showSidePanelInManager: true, toolbarAction: 'brainDump' });
            click(tab);
            expect(handlers.brainDump).toHaveBeenCalledWith(tab);
            await ready;
        });
    }
});
