/** @jest-environment jsdom */
import { initI18n } from '@/i18n';
import { toast } from './Toast';
import { showSavedAddressFailures } from './saved-address-feedback';

jest.mock('./Toast', () => ({ toast: { warning: jest.fn(), error: jest.fn() } }));

beforeAll(async () => initI18n({ language: 'en' }));
beforeEach(() => jest.clearAllMocks());

it('gives Chrome file failures both settings and copy actions', async () => {
    const url = 'file:///tmp/chrome.html';
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    (chrome.tabs.create as jest.Mock).mockResolvedValue({ id: 2 });
    showSavedAddressFailures([{ reason: 'fileAccess', url }]);

    const [message, options] = jest.mocked(toast.warning).mock.calls[0];
    expect(message).toEqual({ key: 'feedback.savedAddress.fileAccess' });
    const settings = options?.action;
    const copy = options?.cancel;
    if (!settings || typeof settings !== 'object' || !('onClick' in settings)
        || !copy || typeof copy !== 'object' || !('onClick' in copy)) throw new Error('Missing buttons');
    expect(settings.label).toBe('Open extension settings');
    expect(copy.label).toBe('Copy address');
    const event = { preventDefault: jest.fn() } as never;
    settings.onClick(event);
    copy.onClick(event);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
    expect(writeText).toHaveBeenCalledWith(url);
});

it('only offers copy for Firefox file failures and other refused addresses', () => {
    showSavedAddressFailures([
        { reason: 'fileFirefox', url: 'file:///tmp/firefox.html' },
        { reason: 'address', url: 'chrome://settings' },
    ], 'archive-view');
    expect(toast.warning).toHaveBeenCalledTimes(2);
    for (const [, options] of jest.mocked(toast.warning).mock.calls) {
        expect(options).toMatchObject({ toasterId: 'archive-view', action: { label: 'Copy address' } });
        expect(options?.cancel).toBeUndefined();
    }
});
