import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ExcludedDataDialog } from '@/components/ExcludedDataDialog';

const ITEMS = ['archives', 'activity', 'chats', 'accounts', 'articles'] as const;

export function BackupExclusions({ session = false }: { session?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const items = ([...ITEMS, session ? 'privateWindows' : 'openWindows'] as const).map(key => ({
    heading: t(`settings.backup.exclusions.${key}.title`),
    description: t(`settings.backup.exclusions.${key}.description`),
  }));
  const heading = t('settings.backup.exclusions.title');
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 rounded-full text-info hover:text-info hover:bg-info/10"
        aria-label={heading}
        title={heading}
        onClick={() => setOpen(true)}
      >
        <Info className="h-4 w-4" />
      </Button>
      <ExcludedDataDialog
        open={open}
        onOpenChange={setOpen}
        heading={heading}
        description={t(session ? 'settings.backup.exclusions.sessionDescription' : 'settings.backup.exclusions.description')}
        items={items}
      />
    </>
  );
}
