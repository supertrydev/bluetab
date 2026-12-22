import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModalTemplate } from '@/components/ui/modal-template';
import { ToastManager, toast } from '@/components/Toast';
import { t } from '@/i18n';
import { applySaved, previewSaved } from '@/services/flow-saved';

export function SavedPreview({ close }: { close: () => void }) {
    const [plan, setPlan] = useState<Awaited<ReturnType<typeof previewSaved>>>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => {
        void previewSaved().then(setPlan).catch(() => setError(t('flow.page.loadFailed')));
    }, []);
    async function apply() {
        if (!plan || busy) return;
        setBusy(true);
        try {
            const receipt = await applySaved(plan);
            if (!receipt) return setError(t('flow.stale'));
            ToastManager.getInstance().undo(t('flow.moved', { count: plan.moves.length }), receipt);
            close();
        } catch {
            toast.error(t('flow.page.ruleUpdateFailed'));
        } finally {
            setBusy(false);
        }
    }
    return <ModalTemplate open dismissible={!busy} heading={t('flow.run')} onOpenChange={open => !open && close()}
        footer={<>
            <Button variant="ghost" disabled={busy} onClick={close}>{t('common.cancel')}</Button>
            <Button disabled={busy || !plan?.moves.length || !!error} onClick={apply}>{t('flow.confirm')}</Button>
        </>}>
        {error ? <p role="alert">{error}</p> : !plan ? <p role="status">{t('common.loading')}</p> : <>
            <p className="text-sm font-medium">{t('flow.moving', { count: plan.moves.length })} {t('flow.removing', { count: plan.removed })}</p>
            <p className="text-xs text-text-muted">{t('flow.skip')}</p>
            <ul className="divide-y divide-border text-sm [overflow-wrap:anywhere]">
                {plan.moves.map(({ from, to, tab }) => <li key={tab.id} className="space-y-1 py-3">
                    <bdi dir="auto" className="font-medium">{tab.title || tab.url}</bdi>
                    <bdi dir="ltr" className="block text-xs text-text-muted">{tab.url}</bdi>
                    <div className="flex items-center gap-2"><bdi dir="auto">{from.name}</bdi>
                        <ArrowRight size={15} className="shrink-0 rtl:rotate-180" /><bdi className="text-primary" dir="auto">{to.name}</bdi>
                    </div>
                </li>)}
            </ul>
        </>}
    </ModalTemplate>;
}
