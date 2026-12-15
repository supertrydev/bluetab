import { useTranslation } from 'react-i18next';

interface ChoiceProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
}

function Choice({ checked, onChange, disabled, label, note }: ChoiceProps & { label: string; note?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={event => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
      />
      <span>
        <span className="block">{label}</span>
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </span>
    </label>
  );
}

export function BackupReplacementChoice(props: ChoiceProps) {
  const { t } = useTranslation();
  return <Choice {...props} label={t('dataSafety.replaceMatchingItems')} note={t('dataSafety.replaceMatchingItemsWarning')} />;
}

export function BackupSettingsChoice(props: ChoiceProps) {
  const { t } = useTranslation();
  return <Choice {...props} label={t('dialogs.restoreBackup.alsoSettings')} note={t('dialogs.restoreBackup.alsoSettingsNote')} />;
}
