import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoginModal } from '@/components/auth/LoginModal';
import { ProUpgradeModal } from '@/components/auth/ProUpgradeModal';
import type { UseAuthReturn } from '@/components/auth/useAuth';
import { getAuthState } from '@/utils/auth-state';

export function useBluetShareGate({ isLoggedIn, isPro }: Pick<UseAuthReturn, 'isLoggedIn' | 'isPro'>) {
    const { t } = useTranslation();
    const [step, setStep] = useState<'info' | 'sign-in' | 'pricing' | null>(null);
    const menuTrigger = useRef<HTMLButtonElement | null>(null);

    function shareOrExplain(share: () => Promise<void>, trigger: HTMLButtonElement | null) {
        if (isLoggedIn && isPro) {
            void share();
        } else {
            menuTrigger.current = trigger;
            setStep('info');
        }
    }

    function restoreMenuFocus(event: Event) {
        if (document.activeElement?.closest('[role="dialog"]')) return;
        event.preventDefault();
        menuTrigger.current?.focus();
    }

    async function showPricingAfterLogin() {
        const account = await getAuthState();
        if (account.isLoggedIn && !account.isPro) setStep('pricing');
    }

    const shareGateDialog = (
        <>
            <ProUpgradeModal
                open={step === 'info' || step === 'pricing'}
                onClose={() => setStep(null)}
                title={t('settings.groupMenu.labels.shareToBluet')}
                description={t('options.groupMenu.bluetShareDescription')}
                requirement={t('options.manager.shareToBluetRequiresPro')}
                onSignIn={isLoggedIn || step === 'pricing' ? undefined : () => setStep('sign-in')}
                onCloseAutoFocus={restoreMenuFocus}
            />
            {step === 'sign-in' && (
                <LoginModal
                    isOpen
                    onClose={() => setStep(null)}
                    onSuccess={() => { void showPricingAfterLogin(); }}
                    onCloseAutoFocus={restoreMenuFocus}
                />
            )}
        </>
    );

    return { shareOrExplain, shareGateDialog };
}
