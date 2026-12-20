/** @jest-environment jsdom */

import { act, type MouseEvent as ReactMouseEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { toast } from '@/components/Toast';
import { AIGroupOrganizerError } from '@/services/ai-group-organizer';
import { getAuthState } from '@/utils/auth-state';
import { getDefaultFlowSettings } from '@/types/flow';
import { FlowStorageService } from '@/utils/flow-storage';
import { organizeOpenTabs } from '../organize-open-tabs';
import { ActionBar } from './ActionBar';

jest.mock('@/components/Toast', () => ({
    toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
jest.mock('@/utils/auth-state', () => ({ getAuthState: jest.fn() }));
jest.mock('@/utils/flow-storage', () => ({ FlowStorageService: { getFlowSettings: jest.fn() } }));
jest.mock('../organize-open-tabs', () => ({
    AIGroupOrganizerError: jest.requireActual('@/services/ai-group-organizer').AIGroupOrganizerError,
    organizeOpenTabs: jest.fn(),
}));
jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) => {
            const text = toolbarCopy[key.replace('sidepanel.actionBar.', '')] ?? key;
            return options ? `${text} ${JSON.stringify(options)}` : text;
        },
    }),
}));
jest.mock('@/components/ai/AINoticeDialog', () => ({
    useAINotice: () => ({ showNoticeOnce: async () => {}, noticeDialog: null }),
}));

const onApplyFlow = jest.fn();
let toolbarCopy: Record<string, string>;
let root: Root;
let container: HTMLDivElement;

function button(label: string) {
    const match = [...container.querySelectorAll('button')].find(node => node.textContent === `sidepanel.actionBar.${label}`);
    expect(match).toBeDefined();
    return match!;
}

async function renderToolbar() {
    await act(async () => root.render(
        <ActionBar selectedTabs={[]} isSelectionMode={false} groups={[]}
            onToggleSelectionMode={jest.fn()} onClearSelection={jest.fn()} onNewGroup={jest.fn()}
            onApplyFlow={onApplyFlow} onSaveToBlueTab={jest.fn()} onMoveToGroup={jest.fn()} />,
    ));
}

beforeEach(async () => {
    jest.clearAllMocks();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    jest.mocked(getAuthState).mockResolvedValue({
        isLoggedIn: true, isPro: true, user: null, subscription: null, lastChecked: 0, offlineSince: null,
    });
    jest.mocked(FlowStorageService.getFlowSettings).mockResolvedValue({
        ...getDefaultFlowSettings(), enabled: true,
    });
    container = document.createElement('div');
    container.dir = 'rtl';
    container.style.width = '260px';
    document.body.append(container);
    root = createRoot(container);
    toolbarCopy = {};
    await renderToolbar();
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});

it.each(['ar', 'en', 'es', 'id', 'pt-BR', 'tr'])(
    'renders the complete %s labels together in a narrow panel with the locale direction',
    async (lang) => {
        const locale = JSON.parse(readFileSync(resolve(process.cwd(), 'src/i18n/locales', `${lang}.json`), 'utf8'));
        toolbarCopy = locale.sidepanel.actionBar;
        container.dir = lang === 'ar' ? 'rtl' : 'ltr';
        container.style.width = '240px';
        await renderToolbar();

        const [select, flow, organize] = container.querySelectorAll('button');
        expect(select.textContent).toBe(toolbarCopy.select);
        expect(flow.textContent).toBe(toolbarCopy.flow);
        expect(organize.textContent).toBe(toolbarCopy.organize);
        expect(flow.nextElementSibling).toBe(organize);
        expect(organize.closest('[dir]')?.getAttribute('dir')).toBe(lang === 'ar' ? 'rtl' : 'ltr');
    },
);

it('keeps the no-rules feedback and applies Flow when a rule is enabled', async () => {
    await act(async () => button('flow').click());
    expect(container.querySelector('[role="status"]')?.textContent).toContain('sidepanel.actionBar.noFlowRules');
    expect(onApplyFlow).not.toHaveBeenCalled();
    jest.mocked(FlowStorageService.getFlowSettings).mockResolvedValue({
        ...getDefaultFlowSettings(),
        enabled: true,
        rules: [{
            id: 'rule-1', name: 'Work', enabled: true, priority: 1, created: 0, modified: 0,
            conditions: [{ id: 'domain', type: 'domain_equals', value: 'example.test' }],
            action: { type: 'create_group', newGroupName: 'Work' },
        }],
    });
    await act(async () => button('flow').click());
    expect(onApplyFlow).toHaveBeenCalledTimes(1);
    expect(organizeOpenTabs).not.toHaveBeenCalled();
});

it.each(['flow', 'organize'])('opens the existing Pro modal for %s', async (action) => {
    jest.mocked(getAuthState).mockResolvedValue({
        isLoggedIn: true, isPro: false, user: null, subscription: null, lastChecked: 0, offlineSince: null,
    });
    await act(async () => button(action).click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('sidepanel.actionBar.proFeature');
    expect(organizeOpenTabs).not.toHaveBeenCalled();
    expect(onApplyFlow).not.toHaveBeenCalled();
});

it('disables Organize while running and explains an undersized scope in place', async () => {
    let finish!: (value: { status: 'too_few_tabs' }) => void;
    jest.mocked(organizeOpenTabs).mockReturnValue(new Promise(resolve => { finish = resolve; }));

    await act(async () => button('organize').click());
    expect(button('organize').disabled).toBe(true);
    expect(button('organize').getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('[role="status"].sr-only:last-of-type')?.textContent).toContain('sidepanel.actionBar.organizing');

    await act(async () => finish({ status: 'too_few_tabs' }));
    expect(button('organize').disabled).toBe(false);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('sidepanel.actionBar.organizeTooFew');
});

it('links to the existing Account sign-in when the endpoint needs authentication', async () => {
    jest.mocked(organizeOpenTabs).mockRejectedValue(new AIGroupOrganizerError('auth_required', 'expired'));
    await act(async () => button('organize').click());
    expect(toast.info).toHaveBeenCalledWith('sidepanel.actionBar.organizeSignIn', {
        action: { label: 'auth.account.signIn', onClick: expect.any(Function) },
    });
    const action = jest.mocked(toast.info).mock.calls[0][1]?.action;
    if (action && typeof action === 'object' && 'onClick' in action) {
        action.onClick({} as ReactMouseEvent<HTMLButtonElement>);
    }
    expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: 'chrome-extension://test-extension-id/src/account/index.html',
    });
});

it('announces the tabs and groups that actually changed and shows the Opera notice', async () => {
    jest.mocked(organizeOpenTabs).mockResolvedValue({
        status: 'applied', tabCount: 3, groupCount: 2, skippedSmallGroups: true,
    });
    await act(async () => button('organize').click());
    expect(toast.info).toHaveBeenCalledWith('sidepanel.tabsPanel.operaGroupMinimum');
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('organizedTabs'));
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('organizedGroups'));
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('3'));
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('2'));
});

it('shows the localized allowance message with the scheduled retry time', async () => {
    jest.mocked(organizeOpenTabs).mockRejectedValue(
        new AIGroupOrganizerError('allowance_exhausted', 'cap', Date.parse('2027-01-01T10:00:00Z')),
    );
    await act(async () => button('organize').click());
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/organizeAllowanceRetry.*"time":".*2027/));
});

it('does not reuse the round selection buttons for the wide ones, so nothing grows when selection ends', async () => {
    const render = (isSelectionMode: boolean) => act(async () => root.render(
        <ActionBar selectedTabs={[]} isSelectionMode={isSelectionMode} groups={[]}
            onToggleSelectionMode={jest.fn()} onClearSelection={jest.fn()} onNewGroup={jest.fn()}
            onApplyFlow={onApplyFlow} onSaveToBlueTab={jest.fn()} onMoveToGroup={jest.fn()} />,
    ));
    await render(true);
    const round = [...container.querySelectorAll('button')];
    expect(round[round.length - 1].ariaLabel).toBe('sidepanel.actionBar.done');
    await render(false);
    const wide = [...container.querySelectorAll('button')];
    expect(wide.length).toBeGreaterThan(0);
    expect(wide.filter(node => round.includes(node))).toEqual([]);
});
