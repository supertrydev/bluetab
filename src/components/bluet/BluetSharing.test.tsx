/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAuth, type UseAuthReturn } from '@/components/auth/useAuth';
import { NavProjects } from '@/components/nav-projects';
import { SidebarProvider } from '@/components/ui/sidebar';
import { GroupMenu } from '@/options/components/GroupMenu';
import { BluetBridgeService } from '@/services/bluet-bridge-service';
import * as authState from '@/utils/auth-state';
import { getDefaultSettings } from '@/utils/sorting';
import { Storage } from '@/utils/storage';
import type { Project, TabGroup } from '@/types/models';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/components/auth/useAuth', () => ({ useAuth: jest.fn() }));

const project: Project = {
    id: 'project-1', name: 'Research', icon: 'folder', color: 'blue',
    searchScope: 'project', created: 0, modified: 0,
};
const group: TabGroup = { id: 'group-1', name: 'Reading', tabs: [], created: 0, modified: 0 };
const callback = () => {};
const freeAccount = { isLoggedIn: true, isPro: false };
const signedOut = { isLoggedIn: false, isPro: false };
const login = jest.fn();
type Entitlement = Pick<UseAuthReturn, 'isLoggedIn' | 'isPro'>;

let container: HTMLDivElement;
let root: Root;

function press(element: HTMLElement, key: string) {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

function menuItem(label: string) {
    const match = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        node => node.textContent?.startsWith(label),
    );
    expect(match).toBeDefined();
    return match!;
}

function dialogButton(label: string) {
    const match = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
        node => node.textContent === label,
    );
    expect(match).toBeDefined();
    return match!;
}

async function openProjectMenu(entitlement: Entitlement) {
    jest.mocked(useAuth).mockReturnValue({
        ...entitlement,
        isLoading: false,
        user: null,
        subscription: null,
        login,
        logout: jest.fn(),
        refresh: jest.fn(),
    });
    await act(async () => root.render(
        <SidebarProvider>
            <NavProjects
                projects={[project]}
                activeProjectId={null}
                onSelectProject={callback}
                onCreateProject={callback}
                onEditProject={callback}
                onDeleteProject={callback}
            />
        </SidebarProvider>,
    ));
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    await act(async () => { trigger.focus(); press(trigger, 'Enter'); });
    return trigger;
}

async function chooseProjectShare(entitlement: Entitlement) {
    const trigger = await openProjectMenu(entitlement);
    const shareItem = menuItem('navigation.projects.shareToBluet');
    expect(shareItem.textContent).toContain('PRO');
    await act(async () => shareItem.click());
    return trigger;
}

beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: () => ({ addEventListener: callback, removeEventListener: callback }),
    });
    jest.clearAllMocks();
    jest.spyOn(BluetBridgeService, 'getSharedRefs').mockResolvedValue([]);
    jest.spyOn(BluetBridgeService, 'isConnected').mockResolvedValue(true);
    jest.spyOn(BluetBridgeService, 'shareProject').mockResolvedValue({
        success: true, fullUrl: 'https://bluet.in/research',
    });
    jest.spyOn(Storage, 'get').mockResolvedValue(null);
    const localGet = chrome.storage.local.get as jest.Mock;
    localGet.mockResolvedValue({});
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.restoreAllMocks();
});

it('shows the group sharing action and its Pro badge for a free account', async () => {
    const share = jest.fn();
    await act(async () => root.render(
        <GroupMenu group={group} settings={getDefaultSettings()} projects={[]}
            bluet_sharedRefs={[]} onOpenTagModal={callback} onOpenNotesModal={callback}
            onToggleLock={callback} onCopyLinks={callback} onShareToBluet={share}
            onShowInfo={callback} onArchive={callback} onAssignToProject={callback}
            onSetReminder={callback} onDelete={callback} />,
    ));
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    await act(async () => { trigger.focus(); press(trigger, 'Enter'); });
    const submenu = menuItem('options.groupMenu.shareTo');
    await act(async () => { submenu.focus(); press(submenu, 'ArrowRight'); });
    const shareItem = menuItem('settings.groupMenu.labels.shareToBluet');
    expect(shareItem.textContent).toContain('PRO');
    await act(async () => shareItem.click());
    expect(share).toHaveBeenCalledWith(group, trigger);
});

it('publishes through the existing project share action for a Pro account', async () => {
    await chooseProjectShare({ isLoggedIn: true, isPro: true });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(BluetBridgeService.shareProject).toHaveBeenCalledWith(project, []);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://bluet.in/research' });
});

it('offers Update on Bluet for a shared project and keeps the free account gate', async () => {
    jest.mocked(BluetBridgeService.getSharedRefs).mockResolvedValue([
        { type: 'project', id: project.id, pageUrl: '/research', sharedAt: 0, lastSyncedAt: 0 },
    ]);
    await openProjectMenu(freeAccount);
    const updateItem = menuItem('navigation.projects.updateOnBluet');
    expect(updateItem.textContent).toBe('navigation.projects.updateOnBluet');
    await act(async () => updateItem.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('options.manager.shareToBluetRequiresPro');
    expect(BluetBridgeService.shareProject).not.toHaveBeenCalled();
});

it('explains link sharing and opens pricing for a free account', async () => {
    await chooseProjectShare(freeAccount);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('options.groupMenu.bluetShareDescription');
    expect(dialog?.textContent).toContain('options.manager.shareToBluetRequiresPro');
    await act(async () => dialogButton('auth.account.upgrade').click());
    expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: 'https://supertry.net/dashboard?upgrade=bluetab-pro',
    });
    expect(BluetBridgeService.shareProject).not.toHaveBeenCalled();
});

it('returns keyboard focus to the project menu after dismissing the share dialog', async () => {
    const trigger = await chooseProjectShare(freeAccount);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    await act(async () => press(document.activeElement as HTMLElement, 'Escape'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
});

it('offers the existing sign-in form first for a signed-out account', async () => {
    await chooseProjectShare(signedOut);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('options.groupMenu.bluetShareDescription');
    await act(async () => dialogButton('auth.account.signIn').click());
    expect(document.querySelector('[role="dialog"] input[autocomplete="email"]')).not.toBeNull();
    expect(document.querySelector('[role="dialog"] input[autocomplete="current-password"]')).not.toBeNull();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(BluetBridgeService.shareProject).not.toHaveBeenCalled();
});

it('shows the pricing action after a signed-out user signs in with a free account', async () => {
    jest.spyOn(authState, 'getAuthState').mockResolvedValue({
        ...freeAccount, user: null, subscription: null, lastChecked: 0, offlineSince: null,
    });
    login.mockResolvedValue({ success: true });
    await chooseProjectShare(signedOut);
    await act(async () => dialogButton('auth.account.signIn').click());

    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
        const email = document.querySelector<HTMLInputElement>('input[autocomplete="email"]')!;
        const password = document.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;
        setValue.call(email, 'reader@example.test');
        email.dispatchEvent(new Event('input', { bubbles: true }));
        setValue.call(password, 'sample-password');
        password.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => dialogButton('auth.login.signIn').click());

    expect(dialogButton('auth.account.upgrade')).toBeDefined();
    expect(BluetBridgeService.shareProject).not.toHaveBeenCalled();
});
