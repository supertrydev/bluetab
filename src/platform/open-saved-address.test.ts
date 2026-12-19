import { tryOpenSavedAddress } from './open-saved-address';

jest.mock('./browser-target', () => ({ IS_FIREFOX: false }));

const target = jest.requireMock('./browser-target') as { IS_FIREFOX: boolean };
const file = 'file:///tmp/test.html';

afterEach(() => {
    target.IS_FIREFOX = false;
    Reflect.deleteProperty(chrome, 'extension');
});

it('uses the Chrome file access check before attempting to open the address', async () => {
    const open = jest.fn().mockResolvedValue({ id: 1 });
    const permission = jest.fn((callback: (allowed: boolean) => void) => callback(false));
    Object.assign(chrome, { extension: { isAllowedFileSchemeAccess: permission } });
    await expect(tryOpenSavedAddress(file, open)).resolves.toEqual({ failure: { url: file, reason: 'fileAccess' } });
    expect(open).not.toHaveBeenCalled();

    permission.mockImplementation(callback => callback(true));
    await expect(tryOpenSavedAddress(file, open)).resolves.toEqual({ opened: { id: 1 } });
});

it('reports Firefox files separately from other rejected addresses without checking error text', async () => {
    target.IS_FIREFOX = true;
    const open = jest.fn().mockRejectedValue(new Error('Localized browser error'));
    await expect(tryOpenSavedAddress(file, open)).resolves.toEqual({ failure: { url: file, reason: 'fileFirefox' } });
    expect(open).not.toHaveBeenCalled();
    const url = 'chrome://settings';
    await expect(tryOpenSavedAddress(url, open)).resolves.toEqual({ failure: { url, reason: 'address' } });
});
