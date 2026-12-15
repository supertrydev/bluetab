import { useEffect, useState } from 'react';
import { ArrowDownToLine } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDirection } from '@radix-ui/react-direction';
import { Button } from '@/components/ui/button';
import { UPDATE_FROM_MANAGER, WAITING_UPDATE_KEY } from '@/config/config';
import { isolateBidi } from '@/i18n/bidi';

export function UpdateNotice({ hash }: { hash: string }) {
  const [version, setVersion] = useState<string>();
  const [updating, setUpdating] = useState(false);
  const { t } = useTranslation();
  const direction = useDirection();

  useEffect(() => {
    let receivedChange = false;
    const onChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
      if (area !== 'session' || !changes[WAITING_UPDATE_KEY]) return;
      receivedChange = true;
      setVersion(changes[WAITING_UPDATE_KEY].newValue);
    };
    chrome.storage.onChanged.addListener(onChange);
    void chrome.storage.session.get(WAITING_UPDATE_KEY).then(stored => {
      if (!receivedChange) setVersion(stored[WAITING_UPDATE_KEY]);
    }).catch(() => {});
    return () => {
      receivedChange = true;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  if (!version) return null;
  const label = t('components.extensionUpdate.updateNow');
  const notice = t('components.extensionUpdate.ready', { version: direction === 'rtl' ? isolateBidi(version, 'ltr') : version });
  return (
    <div className="px-2 pb-1 group-data-[collapsible=icon]:px-0">
      <p role="status" className="mb-1 truncate text-xs text-text-muted group-data-[collapsible=icon]:sr-only" title={notice}>{notice}</p>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-start px-0 group-data-[collapsible=icon]:justify-center"
        title={label}
        aria-label={label}
        disabled={updating}
        onClick={() => {
          setUpdating(true);
          void chrome.runtime.sendMessage({ type: UPDATE_FROM_MANAGER, hash }).catch(() => {}).finally(() => setUpdating(false));
        }}
      >
        <ArrowDownToLine aria-hidden="true" />
        <span className="group-data-[collapsible=icon]:hidden">{label}</span>
      </Button>
    </div>
  );
}
