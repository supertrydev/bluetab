import { IS_FIREFOX } from './browser-target';

export type AddressFailureReason = 'fileAccess' | 'fileFirefox' | 'address';
export const RESTORE_FAILURE_KEY_PREFIX = 'restore_failures:';

export interface AddressFailure {
    url: string;
    reason: AddressFailureReason;
}

export function isSupportedSavedAddress(url: string): boolean {
    try {
        return ['http:', 'https:', 'file:'].includes(new URL(url).protocol);
    } catch {
        return false;
    }
}

export async function tryOpenSavedAddress<T>(
    url: string,
    open: () => Promise<T>,
): Promise<{ opened: T; failure?: never } | { failure: AddressFailure; opened?: never }> {
    const file = /^file:/i.test(url.trim());
    if (file) {
        if (IS_FIREFOX) return { failure: { url, reason: 'fileFirefox' } };
        if (await isFileAccessAllowed() === false) return { failure: { url, reason: 'fileAccess' } };
    }
    try {
        return { opened: await open() };
    } catch {
        const reason = file && await isFileAccessAllowed() !== true ? 'fileAccess' : 'address';
        return { failure: { url, reason } };
    }
}

async function isFileAccessAllowed(): Promise<boolean | undefined> {
    if (!chrome.extension?.isAllowedFileSchemeAccess) return undefined;
    return new Promise<boolean | undefined>((resolve) => {
        try {
            chrome.extension.isAllowedFileSchemeAccess(allowed => {
                resolve(chrome.runtime.lastError ? undefined : allowed);
            });
        } catch {
            resolve(undefined);
        }
    });
}
