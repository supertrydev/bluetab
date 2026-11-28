import { useId, useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface ArchivePasswordNoticeProps {
    description: string;
    hint?: string;
}

function getReadableHint(hint?: string) {
    if (!hint) return undefined;
    try {
        const parsed = JSON.parse(hint);
        if (parsed?.data && parsed?.iv && parsed?.salt) return undefined;
    } catch {
        // Older archives can store an encrypted hint, while newer hints are plain text.
    }
    return hint;
}

export function ArchivePasswordNotice({ description, hint }: ArchivePasswordNoticeProps) {
    const { t } = useTranslation();
    const readableHint = getReadableHint(hint);

    return (
        <div className="space-y-2 rounded-lg border border-border bg-warning-muted p-4 text-sm">
            <p className="flex items-center gap-2 font-medium text-warning">
                <Lock aria-hidden="true" className="h-4 w-4 shrink-0" />
                {t('archive.item.passwordProtected')}
            </p>
            <p className="text-text-strong">{description}</p>
            {readableHint && (
                <p className="text-text-strong">
                    <strong>{t('archive.view.hint')}</strong>{' '}
                    <bdi dir="auto">{readableHint}</bdi>
                </p>
            )}
        </div>
    );
}

interface ArchivePasswordFieldProps {
    value: string;
    onChange: (value: string) => void;
    error?: string;
}

export function ArchivePasswordField({ value, onChange, error }: ArchivePasswordFieldProps) {
    const { t } = useTranslation();
    const id = useId();
    const errorId = useId();
    const [showPassword, setShowPassword] = useState(false);

    return (
        <div className="space-y-2">
            <Label htmlFor={id}>{t('archive.view.password')}</Label>
            <div className="relative">
                <Input
                    id={id}
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    value={value}
                    onChange={event => onChange(event.target.value)}
                    placeholder={t('archive.view.passwordPlaceholder')}
                    className="ps-11 pe-11 aria-[invalid=true]:border-[var(--danger-text)]"
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    autoFocus
                />
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute end-1 top-1/2 h-8 w-8 -translate-y-1/2"
                    onClick={() => setShowPassword(visible => !visible)}
                    aria-label={t(showPassword ? 'popup.passwordInput.hidePassword' : 'popup.passwordInput.showPassword')}
                >
                    {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </Button>
            </div>
            {error && <p id={errorId} role="alert" dir="auto" className="text-sm text-danger">{error}</p>}
        </div>
    );
}
