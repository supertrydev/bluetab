import { getLanguageDirection, initI18n, t } from '@/i18n';
import { isolateBidi } from '@/i18n/bidi';
import { canShowExtensionNotifications } from '@/platform/notification-permission';
import { createUncountedTab } from '@/services/stats-service';
import { getReleaseChangesPath } from '@/utils/release-changes-route';

const ANNOUNCED_VERSIONS_KEY = 'announced_update_versions';
const NOTIFICATION_PREFIX = 'bluetab-update-';

async function announceUpdate(details: chrome.runtime.InstalledDetails): Promise<void> {
  if (details.reason !== 'update' || !details.previousVersion) return;
  const version = chrome.runtime.getManifest().version;
  if (version === details.previousVersion) return;

  const stored = await chrome.storage.local.get(ANNOUNCED_VERSIONS_KEY);
  const announcedVersions = (stored[ANNOUNCED_VERSIONS_KEY] as string[] | undefined) ?? [];
  if (announcedVersions.includes(version) || !await canShowExtensionNotifications()) return;

  const language = await initI18n();
  const displayedVersion = getLanguageDirection(language) === 'rtl' ? isolateBidi(version, 'ltr') : version;

  // Persist first so an interrupted background worker cannot show the same update twice.
  await chrome.storage.local.set({ [ANNOUNCED_VERSIONS_KEY]: [...announcedVersions, version] });
  await chrome.notifications.create(`${NOTIFICATION_PREFIX}${version}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('src/assets/icon48.png'),
    title: t('notifications.appTitle'),
    message: t('notifications.extensionUpdated', { version: displayedVersion }),
  });
}

export function registerUpdateNotifications(): void {
  let queue = Promise.resolve();
  chrome.runtime.onInstalled.addListener((details) => {
    queue = queue.then(() => announceUpdate(details)).catch((error) => {
      console.warn('[Bluetab] Update notification failed:', error);
    });
    return queue;
  });

  chrome.notifications.onClicked.addListener(async (notificationId) => {
    if (!notificationId.startsWith(NOTIFICATION_PREFIX)) return;
    const version = notificationId.slice(NOTIFICATION_PREFIX.length);
    if (!version) return;
    try {
      await createUncountedTab({ url: chrome.runtime.getURL(getReleaseChangesPath(version)) });
      await chrome.notifications.clear(notificationId);
    } catch (error) {
      console.warn('[Bluetab] Could not open update changes:', error);
    }
  });
}
