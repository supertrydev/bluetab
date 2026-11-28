import { brainDumpFocusKey, isCurrentBrainDumpFocus, openRelatedBrainDump } from './brain-dump-focus';
import { getBrainDumpSiteMatchForUrl } from './brain-dump-site-indicator';

jest.mock('./brain-dump-site-indicator', () => ({
    getBrainDumpSiteMatchForUrl: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

it('opens directly from the hint gesture and sends only the first related note to that window', async () => {
    const url = 'https://example.com/post';
    const readMatch = jest.mocked(getBrainDumpSiteMatchForUrl);
    readMatch.mockResolvedValueOnce({ count: 2, preview: 'Example', entryId: 'first' });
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

it('ignores an old focus request when opening the panel later', () => {
    expect(isCurrentBrainDumpFocus({ entryId: 'old', requestedAt: Date.now() - 60_000 })).toBe(false);
});

it('targets the manager tab returned by the opener and leaves the browser panel alone', async () => {
    const url = 'https://example.com/post';
    jest.mocked(getBrainDumpSiteMatchForUrl).mockResolvedValueOnce({ count: 1, preview: 'Example', entryId: 'note' });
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
