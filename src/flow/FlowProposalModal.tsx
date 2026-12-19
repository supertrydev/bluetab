import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Sparkles,
    RefreshCw,
    AlertCircle,
    ChevronDown,
    ChevronRight,
    Check,
    ArrowRight,
    Pencil,
} from 'lucide-react';
import { toast } from '@/components/Toast';
import { Button } from '../components/ui/button';
import { ModalTemplate, ModalTemplateSection } from '../components/ui/modal-template';
import { FlowDesignerService } from '../services/flow-designer-service';
import { testRule } from '../services/flow-matcher';
import { Conditions, RuleIcon, Target, type Library } from './RuleSummary';
import { RuleFields, cleanRule, useUnsaved, validate } from './RuleEditor';
import type { OpenPage } from './rules';
import { getAccessToken } from '../utils/auth-state';
import { useAINotice } from '../components/ai/AINoticeDialog';
import { t as translate } from '@/i18n';
import type { ProposedFlowRule, ProposalCache } from '../types/distraction';
import type { FlowRule } from '../types/flow';

// ─── buildAcceptPayload — pure helper (exported for DESIGN-03 unit test) ──────

/**
 * Returns the proposal that should be persisted on accept.
 * The UI layer passes the EDITED proposal (after user modifications) here,
 * not the original AI proposal. This indirection makes the invariant testable
 * without mounting the component.
 *
 * DESIGN-03: The unit test imports this and asserts that the edited fields
 * (not the original AI fields) flow into FlowDesignerService.accept().
 */
export function buildAcceptPayload(editedProposal: ProposedFlowRule): ProposedFlowRule {
    return editedProposal;
}

// ─── ProposalAsFlowRule helper ────────────────────────────────────────────────

/**
 * Coerce a ProposedFlowRule into a FlowRule-shaped object for testRule().
 * The preview id/created/modified are synthetic — never persisted.
 */
function proposalAsFlowRule(proposal: ProposedFlowRule): FlowRule {
    return {
        ...proposal,
        id: 'preview-id',
        created: 0,
        modified: 0,
    };
}

// ─── Block reason copy ────────────────────────────────────────────────────────

function getBlockReasonCopy(reason: string): string {
    const lookup: Record<string, string> = {
        kill_switch: translate('flow.proposalModal.blockReasons.kill_switch'),
        backend_error: translate('flow.proposalModal.blockReasons.backend_error'),
        budget: translate('flow.proposalModal.blockReasons.budget'),
        rate_limit: translate('flow.proposalModal.blockReasons.rate_limit'),
        no_permission: translate('flow.proposalModal.blockReasons.no_permission'),
        insufficient_history: translate('flow.proposalModal.blockReasons.insufficient_history'),
    }
    return lookup[reason] ?? translate('flow.proposalModal.genericError')
}

// ─── Relative time helper ─────────────────────────────────────────────────────

function relativeMinutes(ts: number): string {
    const diffMs = Date.now() - ts;
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return translate('time.justNow');
    if (mins < 60) return translate('time.minutesAgo_other', { count: mins });
    const hrs = Math.floor(mins / 60);
    return translate('time.hoursAgo_other', { count: hrs });
}

interface Props {
    library: Library;
    tabs: OpenPage[];
    onClose: () => void;
}

interface Suggestion {
    original: ProposedFlowRule;
    draft: ProposedFlowRule;
    selected: boolean;
}

function ProposalCard({ item, library, tabs, change, accept, dismiss }: Omit<Props, 'onClose'> & {
    item: Suggestion; change: (patch: Partial<Suggestion>) => void; accept: () => void; dismiss: () => void;
}) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const editedProposal = item.draft;
    const rule = proposalAsFlowRule(editedProposal);
    const matches = tabs.filter(tab => testRule(rule, tab));
    return <article className="space-y-3 border-b border-border py-3 last:border-0">
        <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={item.selected} onChange={e => change({ selected: e.target.checked })} />
            <RuleIcon rule={rule} /><bdi dir="auto">{editedProposal.name}</bdi>
        </label>
        {editing ? <RuleFields rule={rule} library={library}
            change={patch => change({ draft: { ...editedProposal, ...patch } })} /> :
            <div className="flow-suggestion ms-6 text-sm">
                <Conditions rule={rule} /><ArrowRight className="rtl:rotate-180" size={16} />
                <Target rule={rule} library={library} detail />
            </div>}
        <div className="ms-6 space-y-2 text-xs">
            <button className="flex items-center gap-1 text-primary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? <ChevronDown size={13} /> : <ChevronRight className="rtl:rotate-180" size={13} />}
                {t('flow.proposalModal.matchesOpenTabs', { count: matches.length })}
            </button>
            {expanded && <>
                <p dir="auto" className="text-text-muted">{editedProposal.rationale}</p>
                {matches.map(tab => <div key={tab.id}><bdi dir="auto">{tab.title}</bdi>
                    <bdi className="block text-text-muted" dir="ltr">{tab.url}</bdi></div>)}
            </>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
            <Button variant="ghost" size="sm" className="me-auto" onClick={() => setEditing(!editing)}>
                <Pencil />{t(editing ? 'flow.done' : 'common.edit')}
            </Button>
            <Button variant="ghost" size="sm" onClick={dismiss}>{t('flow.proposalModal.dismiss')}</Button>
            <Button variant="outline" size="sm" onClick={accept}><Check />{t('flow.proposalModal.accept')}</Button>
        </div>
    </article>;
}

export function FlowProposalModal({ library, tabs, onClose }: Props) {
    const { t } = useTranslation();
    const { showNoticeOnce, noticeDialog } = useAINotice();
    const [items, setItems] = useState<Suggestion[]>([]);
    const [generated, setGenerated] = useState(0);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [reason, setReason] = useState('');
    const discard = useUnsaved(items.some(item => item.original !== item.draft));
    const selected = items.filter(item => item.selected);

    function load(cache: ProposalCache | null) {
        setGenerated(cache?.generatedAt ?? 0);
        setItems((cache?.proposals ?? []).map(original => ({ original, draft: original, selected: false })));
    }

    useEffect(() => {
        void FlowDesignerService.loadCache().then(load).catch(() => setReason('backend_error')).finally(() => setLoading(false));
    }, []);

    async function suggest() {
        if (!discard()) return;
        setLoading(true);
        setReason('');
        try {
            await showNoticeOnce();
            const token = await getAccessToken();
            if (!token) return setReason('no_permission');
            const result = await FlowDesignerService.propose(token);
            if (result.status === 'blocked') setReason(result.reason);
            else load(result.cache);
        } catch {
            setReason('backend_error');
        } finally {
            setLoading(false);
        }
    }

    async function process(batch: Suggestion[], action: 'accept' | 'dismiss' | 'clear') {
        if (busy) return;
        if (action !== 'accept' && batch.some(item => item.original !== item.draft) && !discard()) return;
        setBusy(true);
        try {
            if (action === 'clear') {
                await FlowDesignerService.clearCache();
                load(null);
                return;
            }
            const done = new Set<Suggestion>();
            for (const item of batch) {
                if (action === 'accept') {
                    const rule = proposalAsFlowRule(item.draft);
                    const error = validate(rule, library);
                    if (error) {
                        toast.error(error);
                        continue;
                    }
                    const result = await FlowDesignerService.accept(buildAcceptPayload({ ...item.draft, ...cleanRule(rule) }), item.original);
                    if (!result.success) {
                        toast.error(t('flow.page.ruleUpdateFailed'));
                        continue;
                    }
                } else {
                    const index = items.filter(other => !done.has(other)).indexOf(item);
                    await FlowDesignerService.dismiss(index);
                }
                done.add(item);
                setItems(old => old.filter(other => other !== item));
            }
            if (done.size) toast.success(t(action === 'accept' ? 'flow.proposalModal.acceptedCount' : 'flow.proposalModal.removedCount', { count: done.size }));
            if (action === 'accept' && done.size === items.length) onClose();
        } catch {
            toast.error(t('flow.proposalModal.genericError'));
        } finally {
            setBusy(false);
        }
    }

    const close = () => { if (discard()) onClose(); };
    return <ModalTemplate open dismissible={!busy} onOpenChange={open => !open && close()} className="sm:max-w-[640px]"
        heading={t('flow.proposalModal.heading')} titleIcon={<Sparkles className="size-5 text-primary" />}
        bodyClassName="space-y-0 [overflow-wrap:anywhere]" headerClassName="border-b border-border pb-5"
        footer={!loading && items.length > 0 && <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button size="sm" variant="ghost" className="text-danger" disabled={busy} onClick={() => process(items, 'clear')}>{t('flow.proposalModal.clearAll')}</Button>
            {selected.length ? <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => process(selected, 'dismiss')}>{t('flow.proposalModal.dismissCount', { count: selected.length })}</Button>
                <Button size="sm" disabled={busy} onClick={() => process(selected, 'accept')}>{t('flow.proposalModal.acceptCount', { count: selected.length })}</Button>
            </div> : <Button size="sm" variant="outline" onClick={close}>{t('flow.done')}</Button>}
        </div>}>
        {noticeDialog}
        {loading ? <p role="status" className="flex items-center justify-center gap-3 py-14 text-sm">
            <RefreshCw className="size-5 animate-spin" />{t('flow.proposalModal.loading')}
        </p> : <fieldset disabled={busy} className="min-w-0">
            {!!generated && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                {t('flow.proposalModal.lastGenerated', { time: relativeMinutes(generated) })}
                <Button size="sm" variant="outline" onClick={suggest}><RefreshCw />{t('flow.proposalModal.regenerate')}</Button>
            </div>}
            {reason && <ModalTemplateSection tone="warning" className="my-3 flex items-center gap-2 space-y-0 text-sm">
                <AlertCircle className="size-5 shrink-0" />{getBlockReasonCopy(reason)}
            </ModalTemplateSection>}
            {!items.length && !generated && <div className="mx-auto max-w-sm space-y-4 py-8 text-center">
                <p className="text-sm text-text-muted">{t('flow.proposalModal.emptyDescription')}</p>
                <Button onClick={suggest}><Sparkles />{t('flow.proposalModal.suggestRules')}</Button>
            </div>}
            {items.map(item => <ProposalCard key={item.original.name + item.original.rationale} item={item}
                tabs={tabs} library={library} change={patch => setItems(items.map(other => other === item ? { ...item, ...patch } : other))}
                accept={() => process([item], 'accept')} dismiss={() => process([item], 'dismiss')} />)}
        </fieldset>}
    </ModalTemplate>;
}
