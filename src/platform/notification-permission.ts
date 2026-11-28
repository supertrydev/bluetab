import { IS_FIREFOX } from './browser-target';

export function canShowExtensionNotifications(): Promise<boolean> {
  // Firefox 140 has no getPermissionLevel. Its notification API handles delivery.
  if (IS_FIREFOX || typeof chrome.notifications.getPermissionLevel !== 'function') {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    chrome.notifications.getPermissionLevel((level) => {
      resolve(!chrome.runtime.lastError && level === 'granted');
    });
  });
}
