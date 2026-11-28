/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SidePanelSettings } from '../SidePanelSettings';
import { Storage } from '@/utils/storage';
import { getDefaultSettings } from '@/utils/sorting';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('is off by default, persists the switch, and shows the default toolbar choice only when enabled', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const write = jest.spyOn(Storage, 'set').mockResolvedValue(undefined);
    const initial = getDefaultSettings();
    const onChange = jest.fn();
    try {
        act(() => root.render(<SidePanelSettings settings={initial} onSettingsChange={onChange} />));
        const toggle = host.querySelector<HTMLButtonElement>('#manager-side-panel')!;
        expect(toggle.getAttribute('aria-checked')).toBe('false');
        expect(host.querySelector('#toolbar-action')).toBeNull();

        await act(async () => toggle.click());
        const enabled = { ...initial, showSidePanelInManager: true };
        expect(write).toHaveBeenLastCalledWith('settings', enabled);
        expect(onChange).toHaveBeenLastCalledWith(enabled);
        act(() => root.render(<SidePanelSettings settings={enabled} onSettingsChange={onChange} />));
        const toolbarAction = host.querySelector('#toolbar-action');
        expect(toolbarAction?.textContent).toBe('settings.sidePanel.toolbarAction.sidePanel');
        const description = toolbarAction?.getAttribute('aria-describedby');
        expect(document.getElementById(description!)?.textContent).toBe('settings.sidePanel.toolbarAction.description');

        await act(async () => toggle.click());
        expect(write).toHaveBeenLastCalledWith('settings', { ...initial, showSidePanelInManager: false });
    } finally {
        act(() => root.unmount());
        write.mockRestore();
        host.remove();
    }
});
