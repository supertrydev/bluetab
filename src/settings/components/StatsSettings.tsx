import { useState, useEffect } from 'react';
import { BarChart2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { StatsService } from '@/services/stats-service';

export function StatsSettings() {
  const { t } = useTranslation();
  const [optOut, setOptOut] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    void StatsService.isOptedOut().then(setOptOut).catch(() => setError(true));
  }, []);

  async function update(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError(false);
    try {
      await action();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-border pt-4">
      <h3 className="mb-4 flex items-center gap-2 text-base font-semibold text-foreground">
        <BarChart2 aria-hidden="true" className="size-5" />
        {t('settings.stats.title')}
      </h3>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-foreground">{t('settings.stats.trackingLabel')}</p>
          <p className="text-xs text-muted-foreground">{t('settings.stats.trackingDescription')}</p>
        </div>
        <Switch checked={optOut === false} disabled={busy || optOut === undefined}
          onCheckedChange={checked => void update(async () => {
            await StatsService.setOptOut(!checked);
            setOptOut(!checked);
          })}
          aria-label={t('settings.stats.trackingAria')} />
      </div>
      <Button className="mt-4" variant="outline" disabled={busy} onClick={() => {
        if (window.confirm(t('settings.stats.clearConfirm'))) void update(() => StatsService.clear());
      }}>
        {t('settings.stats.clear')}
      </Button>
      {error && <p role="alert" className="mt-2 text-sm text-foreground">{t('settings.stats.error')}</p>}
    </div>
  );
}
