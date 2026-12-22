import { brainDumpFocusKey, isCurrentBrainDumpFocus, openBrainDumpNote, openBrowserBrainDump, openRelatedBrainDump } from './brain-dump-focus';
import { getBrainDumpSiteMatchForUrl } from './brain-dump-site-indicator';

jest.mock('./brain-dump-site-indicator', () => ({
    getBrainDumpSiteMatchForUrl: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

it('opens directly from the hint gesture and sends only the first related note to that window', async () => {
    const url = 'https://example.com/post';
    const readMatch = jest.mocked(getBrainDumpSiteMatchForUrl);
    readMatch.mockResolvedValueOnce({ count: 2, notes: [], entryId: 'first' });
    const openPanel = jest.fn(async () => {});
    const promise = openRelatedBrainDump({ id: 7, windowId: 9, url } as chrome.tabs.Tab, openPanel);
    expect(openPanel).toHaveBeenCalledWith({ tabId: 7 });
    expect(chrome.storage.session.set).not.toHaveBeenCalled();
    await promise;
    expect(readMatch).toHaveBeenCalledWith(url);
    expect(chrome.storage.session.set).toHaveBeenCalledWith({
        [brainDumpFocusKey(9)]: { entryId: 'first', requestedAt: expect.any(Number) },
    });
});

it('opens the note picked in the list', async () => {
    await openRelatedBrainDump({ id: 7, windowId: 9, url: 'https://example.com/' } as chrome.tabs.Tab, async () => {}, undefined, 'picked');
    expect(getBrainDumpSiteMatchForUrl).not.toHaveBeenCalled();
    expect(chrome.storage.session.set).toHaveBeenCalledWith({
        [brainDumpFocusKey(9)]: { entryId: 'picked', requestedAt: expect.any(Number) },
    });
});

it('ignores an old focus request when opening the panel later', () => {
    expect(isCurrentBrainDumpFocus({ entryId: 'old', requestedAt: Date.now() - 60_000 })).toBe(false);
});

it('targets the manager tab returned by the opener and leaves the browser panel alone', async () => {
    const url = 'https://example.com/post';
    jest.mocked(getBrainDumpSiteMatchForUrl).mockResolvedValueOnce({ count: 1, notes: [], entryId: 'note' });
    const openPanel = jest.fn(async () => {});
    const openManager = jest.fn(async () => 32);
    await openRelatedBrainDump(
        { id: 7, windowId: 9, url } as chrome.tabs.Tab,
        openPanel,
        openManager,
    );
    expect(openManager).toHaveBeenCalledTimes(1);
    expect(openPanel).not.toHaveBeenCalled();
    expect(chrome.storage.session.set).toHaveBeenLastCalledWith({
        'managerBrainDumpFocus:32': { entryId: 'note', requestedAt: expect.any(Number) },
    });
});

describe('the browser side panel', () => {
    const panelPage = { url: expect.stringMatching(/\/src\/sidepanel\/index\.html$/), active: true };
    let open: jest.Mock;

    beforeEach(() => {
        open = jest.fn(async () => {});
        Object.assign(chrome, {
            sidePanel: { open },
            windows: { WINDOW_ID_CURRENT: -2, getLastFocused: jest.fn(async () => ({ id: 9 })), update: jest.fn(async () => ({})) },
        });
        jest.mocked(chrome.tabs.create).mockReset().mockResolvedValue({ id: 32, windowId: 4 } as never);
        (chrome.storage.local.get as jest.Mock).mockImplementation((_key, done) => done?.({ settings: {} }) ?? Promise.resolve({}));
    });

    it('opens during the call and sends the note to that window', async () => {
        const opened = openBrowserBrainDump(9, 'note');
        expect(open).toHaveBeenCalledWith({ windowId: 9 });
        await opened;
        expect(chrome.tabs.create).not.toHaveBeenCalled();
        expect(chrome.storage.session.set).toHaveBeenCalledWith({
            [brainDumpFocusKey(9)]: { entryId: 'note', requestedAt: expect.any(Number) },
        });
    });

    it('opens the panel page in a tab when the browser refuses the panel', async () => {
        open.mockRejectedValue(new Error('no user gesture'));
        await openBrowserBrainDump(9, 'note');
        expect(chrome.tabs.create).toHaveBeenCalledWith({ ...panelPage, windowId: 9 });
    });

    it('opens during a notification click, before anything else is awaited', async () => {
        const opened = openBrainDumpNote('note');
        expect(open).toHaveBeenCalledWith({ windowId: -2 });
        await opened;
        expect(chrome.tabs.create).not.toHaveBeenCalled();
        expect(chrome.windows.update).toHaveBeenCalledWith(9, { focused: true });
        expect(chrome.storage.session.set).toHaveBeenCalledWith({
            [brainDumpFocusKey(9)]: { entryId: 'note', requestedAt: expect.any(Number) },
        });
    });

    it('shows the note in a tab when a notification click cannot open the panel', async () => {
        open.mockRejectedValue(new Error('no window'));
        await openBrainDumpNote('note');
        expect(chrome.tabs.create).toHaveBeenCalledWith(panelPage);
        expect(chrome.storage.session.set).toHaveBeenCalledWith({
            [brainDumpFocusKey(4)]: { entryId: 'note', requestedAt: expect.any(Number) },
        });
    });
});
