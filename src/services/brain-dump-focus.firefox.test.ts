import { isSidePanelInManager, openBrainDumpNote } from './brain-dump-focus';
import { Storage } from '@/utils/storage';

jest.mock('@/platform/browser-target', () => ({ ...jest.requireActual('@/platform/browser-target'), IS_FIREFOX: true }));

const isOpen = jest.fn();

beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(chrome, {
        sidebarAction: { isOpen },
        windows: { getLastFocused: jest.fn(async () => ({ id: 9 })), update: jest.fn(async () => ({})) },
    });
    jest.spyOn(Storage, 'get').mockResolvedValue({ showSidePanelInManager: false });
    jest.mocked(chrome.tabs.create).mockResolvedValue({ id: 32, windowId: 9 } as never);
});

it('shows the note in the manager when the sidebar is closed, because Firefox would refuse to open it', async () => {
    isOpen.mockResolvedValue(false);
    expect(await isSidePanelInManager(9)).toBe(true);
    expect(isOpen).toHaveBeenCalledWith({ windowId: 9 });
    await openBrainDumpNote('note');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: expect.stringMatching(/\/src\/options\/index\.html$/), active: true });
    expect(chrome.storage.session.set).toHaveBeenCalledWith({
        'managerBrainDumpFocus:32': { entryId: 'note', requestedAt: expect.any(Number) },
    });
});

it('uses the sidebar when it is already open', async () => {
    isOpen.mockResolvedValue(true);
    expect(await isSidePanelInManager(9)).toBe(false);
    await openBrainDumpNote('note');
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(chrome.storage.session.set).toHaveBeenCalledWith({
        'brainDumpFocus:9': { entryId: 'note', requestedAt: expect.any(Number) },
    });
});
