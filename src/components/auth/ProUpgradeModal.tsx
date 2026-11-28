import { CircleStar } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { getUpgradeUrl } from '@/utils/feature-gate';

interface ProUpgradeModalProps {
    open: boolean;
    onClose: () => void;
    description: string;
    title?: string;
    requirement?: string;
    onSignIn?: () => void;
    secondaryAction?: { label: string; run: () => void };
    onCloseAutoFocus?: (event: Event) => void;
}

export function ProUpgradeModal({
    open, onClose, description, title, requirement, onSignIn, secondaryAction, onCloseAutoFocus,
}: ProUpgradeModalProps) {
    const { t } = useTranslation();

    return (
        <Dialog open={open} onOpenChange={nextOpen => { if (!nextOpen) onClose(); }}>
            <DialogContent showCloseButton={false} className="max-w-sm" onCloseAutoFocus={onCloseAutoFocus}>
                <DialogHeader className="items-center text-center sm:text-center">
                    <div className="mb-2 flex size-12 items-center justify-center rounded-full bg-primary-muted">
                        <CircleStar aria-hidden="true" className="size-6 text-primary" />
                    </div>
                    <DialogTitle>{title ?? t('sidepanel.actionBar.proFeature')}</DialogTitle>
                    <DialogDescription className="space-y-1.5">
                        <span className="block">{description}</span>
                        <span className="block">{requirement ?? t('sidepanel.actionBar.proDescription2')}</span>
                    </DialogDescription>
                </DialogHeader>
                <DialogFooter className="mt-5 border-t border-border pt-4">
                    <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
                    {secondaryAction && (
                        <Button type="button" variant="ghost" onClick={secondaryAction.run}>
                            {secondaryAction.label}
                        </Button>
                    )}
                    <Button
                        type="button"
                        variant="outline"
                        className="border-field hover:text-text-strong"
                        onClick={onSignIn ?? (() => {
                            onClose();
                            void chrome.tabs.create({ url: getUpgradeUrl() });
                        })}
                    >
                        {onSignIn ? t('auth.account.signIn') : t('auth.account.upgrade')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
