import type { MouseEvent } from 'react';
import { toast } from './Toast';
import { t } from '../i18n';
import { isolateBidi } from '../i18n/bidi';
import { tryOpenSavedAddress, type AddressFailure } from '../platform/open-saved-address';

export function showSavedAddressFailures(failures: AddressFailure[], toasterId?: string): void {
    for (const reason of new Set(failures.map(failure => failure.reason))) {
        const urls = [...new Set(failures.filter(failure => failure.reason === reason).map(failure => failure.url))];
        const addresses = urls.join('\n');
        const copy = {
            label: t('feedback.savedAddress.copy'),
            onClick: () => {
                void navigator.clipboard.writeText(addresses)
                    .catch(() => toast.error({ key: 'feedback.savedAddress.copyFailed' }, { toasterId }));
            },
        };
        const settings = {
            label: t('feedback.savedAddress.extensionSettings'),
            onClick: (event: MouseEvent<HTMLButtonElement>) => {
                event.preventDefault();
                void chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` })
                    .catch(() => toast.error({ key: 'feedback.savedAddress.settingsFailed' }, { toasterId }));
            },
        };
        toast.warning({ key: `feedback.savedAddress.${reason}` }, {
            toasterId,
            duration: Infinity,
            closeButton: true,
            // Text on its own row: beside two buttons it shrinks to one word per line.
            className: 'flex-wrap',
            classNames: { content: 'min-w-0 grow basis-[calc(100%-28px)] break-words' },
            description: urls.map(url => isolateBidi(url, 'ltr')).join(' · '),
            action: reason === 'fileAccess' ? settings : copy,
            ...(reason === 'fileAccess' && { cancel: copy }),
        });
    }
}

export function savedAddressLinkHandlers(url: string, toasterId: string) {
    const open = async (active: boolean) => {
        const result = await tryOpenSavedAddress(url, () => chrome.tabs.create({ url, active }));
        if (result.failure) showSavedAddressFailures([result.failure], toasterId);
    };
    return {
        onClick(event: MouseEvent<HTMLAnchorElement>) {
            event.preventDefault();
            void open(!(event.ctrlKey || event.metaKey));
        },
        onAuxClick(event: MouseEvent<HTMLAnchorElement>) {
            if (event.button !== 1) return;
            event.preventDefault();
            void open(false);
        },
    };
}
