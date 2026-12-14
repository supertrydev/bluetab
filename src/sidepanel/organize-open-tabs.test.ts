import { AIAllowanceService } from '@/services/ai-allowance-service';
import { getAccessToken } from '@/utils/auth-state';
import { organizeOpenTabs } from './organize-open-tabs';

jest.mock('@/utils/auth-state', () => ({ getAccessToken: jest.fn() }));

const windowId = 7;
const group = (id: number, title: string, color: chrome.tabGroups.ColorEnum): chrome.tabGroups.TabGroup =>
    ({ id, title, color, windowId, collapsed: false });
type NativeTab = chrome.tabs.Tab & { splitViewId?: number };
const tab = (id: number, overrides: Partial<NativeTab> = {}): NativeTab => ({
    id, windowId, index: id, title: `Tab ${id}`, url: `https://example.test/${id}`,
    groupId: -1, pinned: false, active: false, highlighted: false, incognito: false,
    selected: false, discarded: false, autoDiscardable: true, ...overrides,
});

const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const originalFetch = globalThis.fetch;
const originalUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
const onMoved = { addListener: jest.fn(), removeListener: jest.fn() };
const onDetached = { addListener: jest.fn(), removeListener: jest.fn() };
const showNotice = jest.fn(async () => {});

function respond(categories: Array<{ name: string; tabIds: number[] }>) {
    return Response.json({ categories });
}

beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockReset();
    globalThis.fetch = fetchMock;
    chrome.windows.getCurrent = jest.fn().mockResolvedValue({ id: windowId });
    chrome.tabs.onMoved = onMoved as unknown as typeof chrome.tabs.onMoved;
    chrome.tabs.onDetached = onDetached as unknown as typeof chrome.tabs.onDetached;
    jest.mocked(chrome.tabs.query).mockResolvedValue([tab(1), tab(2)]);
    jest.mocked(chrome.tabGroups.query).mockResolvedValue([]);
    (chrome.tabs.group as jest.Mock).mockResolvedValue(99);
    (chrome.tabGroups.update as jest.Mock).mockResolvedValue(group(99, 'New', 'blue'));
    jest.mocked(getAccessToken).mockResolvedValue('test-token');
    jest.spyOn(AIAllowanceService, 'syncFromAIResponse').mockResolvedValue(undefined);
});

afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalUserAgent) Object.defineProperty(navigator, 'userAgent', originalUserAgent);
    else Reflect.deleteProperty(navigator, 'userAgent');
    jest.restoreAllMocks();
});

it('sends only eligible tabs, with bounded titles, stripped URLs, current-window seeds, and the UI language', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({ settings: { language: 'pt-BR' } });
    const tabs = [
        tab(1, { title: 'a'.repeat(180), url: 'https://user:secret@example.test/path?q=token#fragment' }),
        tab(2, { url: 'http://example.test:8080/other?key=secret' }),
        tab(3, { pinned: true }),
        tab(4, { groupId: 44 }),
        tab(5, { url: 'chrome://settings' }),
        tab(6, { url: 'about:blank' }),
        tab(7, { url: 'moz-extension://abc/path' }),
        tab(8, { url: 'chrome-extension://abc/path' }),
        tab(9, { url: 'file:///local' }),
        tab(10, { windowId: 8 }),
    ];
    jest.mocked(chrome.tabs.query).mockResolvedValue(tabs);
    jest.mocked(chrome.tabGroups.query).mockResolvedValue([group(44, 'Research', 'blue')]);
    const response = respond([{ name: 'Research', tabIds: [1, 2, 3, 4, 5, 10] }]);
    fetchMock.mockResolvedValue(response);

    await organizeOpenTabs(showNotice);

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/ai\/organize$/);
    expect(options).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer test-token' } });
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(options?.body as string)).toEqual({
        tabs: [
            { id: 1, title: 'a'.repeat(160), url: 'https://example.test/path' },
            { id: 2, title: 'Tab 2', url: 'http://example.test:8080/other' },
        ],
        seedCategories: ['Research'],
        language: 'pt-BR',
    });
    expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId });
    expect(chrome.tabGroups.query).toHaveBeenCalledWith({ windowId });
    expect(chrome.tabs.group).toHaveBeenCalledWith({ groupId: 44, tabIds: [1, 2] });
    expect(AIAllowanceService.syncFromAIResponse).toHaveBeenCalledWith(response);
});

it('checks the scope before opening the notice or contacting AI', async () => {
    jest.mocked(chrome.tabs.query).mockResolvedValue([tab(1), tab(2, { pinned: true })]);
    await expect(organizeOpenTabs(showNotice)).resolves.toEqual({ status: 'too_few_tabs' });
    expect(showNotice).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
});

it('uses the live groups and skips tabs that close, move, pin, group, or become internal', async () => {
    jest.mocked(chrome.tabs.query).mockResolvedValue(Array.from({ length: 9 }, (_, i) => tab(i + 1)));
    const groups = [group(44, 'WORK', 'blue'), group(45, 'Reading', 'red')];
    jest.mocked(chrome.tabGroups.query).mockResolvedValue(groups);
    fetchMock.mockImplementation(async () => {
        onMoved.addListener.mock.calls[0][0](4, { windowId, fromIndex: 4, toIndex: 3 });
        onDetached.addListener.mock.calls[0][0](5, { oldWindowId: windowId, oldPosition: 5 });
        jest.mocked(chrome.tabs.query).mockResolvedValue([
            tab(1), tab(2), tab(4), tab(5), tab(6, { windowId: 8 }), tab(7, { pinned: true }),
            tab(8, { groupId: 12 }), tab(9, { url: 'about:blank' }),
        ]);
        return respond([
            { name: 'work', tabIds: [1, 3, 4] },
            { name: 'New', tabIds: [2, 5, 6, 7, 8, 9] },
        ]);
    });

    await expect(organizeOpenTabs(showNotice)).resolves.toEqual({
        status: 'applied', tabCount: 2, groupCount: 2, skippedSmallGroups: false,
    });
    expect(chrome.tabs.group).toHaveBeenNthCalledWith(1, { groupId: 44, tabIds: [1] });
    expect(chrome.tabs.group).toHaveBeenNthCalledWith(2, { createProperties: { windowId }, tabIds: [2] });
    expect(chrome.tabGroups.update).toHaveBeenCalledWith(99, { title: 'New', color: 'yellow' });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(onMoved.removeListener).toHaveBeenCalledWith(onMoved.addListener.mock.calls[0][0]);
    expect(onDetached.removeListener).toHaveBeenCalledWith(onDetached.addListener.mock.calls[0][0]);
});

it('skips a new singleton on Opera but can add one tab to an existing group', async () => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Chromium/139 OPR/139.0' });
    jest.mocked(chrome.tabGroups.query).mockResolvedValue([group(44, 'Work', 'blue')]);
    fetchMock.mockResolvedValue(respond([{ name: 'Work', tabIds: [1] }, { name: 'Other', tabIds: [2] }]));

    await expect(organizeOpenTabs(showNotice)).resolves.toEqual({
        status: 'applied', tabCount: 1, groupCount: 1, skippedSmallGroups: true,
    });
    expect(chrome.tabs.group).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.group).toHaveBeenCalledWith({ groupId: 44, tabIds: [1] });
});

it('keeps every request within the server limits, including a window with 1001 tabs', async () => {
    jest.mocked(chrome.tabs.query).mockResolvedValue(Array.from({ length: 1001 }, (_, i) => tab(i + 1)));
    jest.mocked(chrome.tabGroups.query).mockResolvedValue(Array.from({ length: 22 }, (_, i) => group(i, `Group ${i}`, 'blue')));
    fetchMock.mockImplementation(async (_url, options) => {
        const { tabs, seedCategories } = JSON.parse(options?.body as string);
        expect(seedCategories).toHaveLength(20);
        return respond([{ name: 'group 0', tabIds: tabs.map((entry: { id: number }) => entry.id) }]);
    });

    await expect(organizeOpenTabs(showNotice)).resolves.toMatchObject({ tabCount: 1001, groupCount: 1 });
    expect(fetchMock.mock.calls.map(([, options]) => JSON.parse(options?.body as string).tabs.length)).toEqual([999, 2]);
});

it('rechecks not-yet-sent tabs before sending a later request', async () => {
    const tabs = Array.from({ length: 1002 }, (_, i) => tab(i + 1));
    jest.mocked(chrome.tabs.query).mockResolvedValue(tabs);
    fetchMock.mockImplementation(async () => {
        jest.mocked(chrome.tabs.query).mockResolvedValue([...tabs.slice(0, -1), tab(1002, { pinned: true })]);
        return respond([{ name: 'Work', tabIds: [1, 1001, 1002] }]);
    });

    await expect(organizeOpenTabs(showNotice)).resolves.toMatchObject({ tabCount: 1, groupCount: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('retries with surviving tabs if a tab closes between validation and grouping', async () => {
    fetchMock.mockResolvedValue(respond([{ name: 'Work', tabIds: [1, 2] }]));
    (chrome.tabs.group as jest.Mock).mockImplementationOnce(async () => {
        jest.mocked(chrome.tabs.query).mockResolvedValue([tab(2)]);
        throw new Error('No tab with id: 1');
    });

    await expect(organizeOpenTabs(showNotice)).resolves.toMatchObject({ tabCount: 1, groupCount: 1 });
    expect(chrome.tabs.group).toHaveBeenLastCalledWith({ createProperties: { windowId }, tabIds: [2] });
});

it('rechecks eligibility after getting the token so a newly pinned tab is never sent', async () => {
    jest.mocked(chrome.tabs.query).mockResolvedValue([tab(1), tab(2), tab(3)]);
    jest.mocked(getAccessToken).mockImplementationOnce(async () => {
        jest.mocked(chrome.tabs.query).mockResolvedValue([tab(1, { pinned: true }), tab(2), tab(3)]);
        return 'test-token';
    });
    fetchMock.mockResolvedValue(respond([{ name: 'Work', tabIds: [2, 3] }]));

    await organizeOpenTabs(showNotice);

    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string).tabs).toEqual([
        { id: 2, title: 'Tab 2', url: 'https://example.test/2' },
        { id: 3, title: 'Tab 3', url: 'https://example.test/3' },
    ]);
});

it('leaves split views alone if a partner is ineligible or assigned to another category', async () => {
    jest.mocked(chrome.tabs.query).mockResolvedValue([
        tab(1, { splitViewId: 80 }), tab(2, { splitViewId: 80, url: 'about:blank' }),
        tab(3, { splitViewId: 90 }), tab(4, { splitViewId: 90 }),
        tab(5, { splitViewId: 100 }), tab(6, { splitViewId: 100 }),
    ]);
    fetchMock.mockResolvedValue(respond([
        { name: 'Work', tabIds: [1, 3, 5, 6] },
        { name: 'Other', tabIds: [4] },
    ]));

    await expect(organizeOpenTabs(showNotice)).resolves.toMatchObject({ tabCount: 2, groupCount: 1 });
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string).tabs.map((entry: { id: number }) => entry.id))
        .toEqual([3, 4, 5, 6]);
    expect(chrome.tabs.group).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.group).toHaveBeenCalledWith({ createProperties: { windowId }, tabIds: [5, 6] });
});

it('rechecks group names so a target renamed during an earlier move is not reused', async () => {
    jest.mocked(chrome.tabGroups.query).mockResolvedValue([group(44, 'Work', 'blue'), group(45, 'Read', 'red')]);
    (chrome.tabs.group as jest.Mock).mockImplementationOnce(async () => {
        jest.mocked(chrome.tabGroups.query).mockResolvedValue([group(44, 'Work', 'blue'), group(45, 'Other', 'red')]);
        return 44;
    });
    fetchMock.mockResolvedValue(respond([{ name: 'Work', tabIds: [1] }, { name: 'Read', tabIds: [2] }]));

    await expect(organizeOpenTabs(showNotice)).resolves.toMatchObject({ tabCount: 2, groupCount: 2 });
    expect(chrome.tabs.group).toHaveBeenNthCalledWith(2, { createProperties: { windowId }, tabIds: [2] });
    expect(chrome.tabGroups.update).toHaveBeenCalledWith(99, { title: 'Read', color: 'yellow' });
});

it.each([
    [401, { error: 'unauthorized' }, { code: 'auth_required' }],
    [403, { error: 'not_pro' }, { code: 'not_pro' }],
    [429, { error: 'token_cap_exceeded', resetAt: '2027-01-01T10:00:00Z' },
        { code: 'allowance_exhausted', retryAt: Date.parse('2027-01-01T10:00:00Z') }],
    [429, { error: 'rate_limit_exceeded' }, { code: 'rate_limited' }],
])('maps HTTP %s and leaves tabs untouched', async (status, payload, error) => {
    fetchMock.mockResolvedValue(Response.json(payload, { status }));
    await expect(organizeOpenTabs(showNotice)).rejects.toMatchObject(error);
    expect(chrome.tabs.group).not.toHaveBeenCalled();
});

it('maps a failed fetch to a network error', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(organizeOpenTabs(showNotice)).rejects.toMatchObject({ code: 'network_error' });
    expect(chrome.tabs.group).not.toHaveBeenCalled();
});
