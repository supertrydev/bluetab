import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalTemplate, ModalTemplateSection } from '../components/ui/modal-template';
import { field } from '@/lib/styles';
import { t } from '@/i18n';
import { FlowConditionTypeSchema, type FlowAction, type FlowCondition, type FlowRule } from '@/types/flow';
import { testRule } from '@/services/flow-matcher';
import { FlowService } from '@/services/flow-service';
import { existingTarget } from '@/services/flow-routing';
import { toast } from '@/components/Toast';
import { isDomain, type OpenPage } from './rules';
import type { Library } from './RuleSummary';

function condition(): FlowCondition {
    return { id: crypto.randomUUID(), type: 'domain_equals', value: '' };
}

export function blankRule(): FlowRule {
    return { id: '', name: '', enabled: true, created: 0, modified: 0, priority: 0, conditions: [condition()],
        action: { type: 'add_to_or_create', newGroupName: '' } };
}

export function validate(rule: FlowRule, library: Library) {
    if (!rule.name.trim()) return t('flow.editor.validation.ruleName');
    if (!rule.conditions.length || rule.conditions.some(c => !FlowService.validateCondition(c).valid)) return t('flow.editor.validation.condition');
    if (rule.action.type === 'add_to_existing_group') {
        if (!existingTarget(rule, library.groups)) return t('flow.editor.validation.targetGroup');
    } else if (!rule.action.newGroupName?.trim()) return t('flow.editor.validation.newGroupName');
}

export function useUnsaved(dirty: boolean) {
    useEffect(() => {
        if (!dirty) return;
        function warn(event: BeforeUnloadEvent) {
            event.preventDefault();
            event.returnValue = true;
        }
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);
    return () => !dirty || window.confirm(t('flow.discard'));
}

interface Fields {
    rule: FlowRule;
    library: Library;
    change: (patch: Partial<FlowRule>) => void;
}

export function RuleFields({ rule, library, change }: Fields) {
    const { conditions, action } = rule;
    const existing = action.type === 'add_to_existing_group';
    const group = existingTarget(rule, library.groups);
    const project = library.projects.find(item => item.id === (existing ? group?.projectId : action.projectId));
    const setAction = (patch: Partial<FlowAction>) => change({ action: { ...action, ...patch } });
    const select = field + ' rounded-input h-10 w-full px-2 text-sm';
    return <div className="flow-fields space-y-4">
        <div className="flow-pair">
            <label>{t('flow.proposalModal.ruleName')}<Input dir="auto" required value={rule.name}
                onChange={e => change({ name: e.target.value })} /></label>
            <label>{t('flow.editor.ruleDescription')}<Input dir="auto" value={rule.description ?? ''}
                onChange={e => change({ description: e.target.value })} /></label>
        </div>
        <section className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3>{t('flow.when')}</h3>
                <select className={field + ' max-w-full rounded-lg h-8 px-2 text-xs'} value={rule.conditionOperator ?? 'AND'}
                    aria-label={t('flow.proposalModal.conditionLogic')}
                    onChange={e => change({ conditionOperator: e.target.value as 'AND' | 'OR' })}>
                    <option value="AND">{t('flow.proposalModal.andLabel')}</option>
                    <option value="OR">{t('flow.proposalModal.orLabel')}</option>
                </select>
            </div>
            {conditions.map((item, index) => {
                const patch = (values: Partial<FlowCondition>) => change({
                    conditions: conditions.map(c => c === item ? { ...item, ...values } : c),
                });
                return <div key={item.id} className="space-y-2">
                    <div className="flow-pair">
                        <label>{t('flow.proposalModal.condition')} {index + 1}
                            <select className={select} value={item.type}
                                onChange={e => patch({ type: FlowConditionTypeSchema.parse(e.target.value) })}>
                                {FlowConditionTypeSchema.options.map(type => <option key={type} value={type}>
                                    {t('flow.conditionTypes.' + type)}
                                </option>)}
                            </select>
                        </label>
                        <label>{t('flow.editor.matchValue')}
                            <Input dir={item.type.startsWith('title_') ? 'auto' : 'ltr'} required value={item.value}
                                placeholder={t('flow.placeholders.' + item.type.split('_')[0])}
                                onChange={e => patch({ value: e.target.value })} />
                        </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                        <label><input type="checkbox" checked={!!item.negate} onChange={e => patch({ negate: e.target.checked })} />{t('flow.exclude')}</label>
                        {!isDomain(item) && <label><input type="checkbox" checked={!!item.caseSensitive}
                            onChange={e => patch({ caseSensitive: e.target.checked })} />{t('flow.case')}</label>}
                        {conditions.length > 1 && <Button type="button" variant="ghost" size="icon" className="ms-auto size-7"
                            aria-label={t('flow.editor.removeCondition', { count: index + 1 })}
                            onClick={() => change({ conditions: conditions.filter(c => c !== item) })}><Trash2 /></Button>}
                    </div>
                </div>;
            })}
            <Button type="button" variant="link" className="h-6 px-0" onClick={() => change({ conditions: [...conditions, condition()] })}>
                <Plus />{t('flow.addCondition')}
            </Button>
        </section>
        <section className="space-y-3 border-t border-border pt-4">
            <h3>{t('flow.send')}</h3>
            <div className="flow-pair">
                {existing ? <div className="text-xs">{t('flow.project')}
                    <bdi className="mt-3 block text-sm" dir="auto">{project?.name ?? t('flow.noProject')}</bdi>
                </div> : <label>{t('flow.project')}
                    <select className={select} value={project?.id ?? ''} onChange={e => setAction({ projectId: e.target.value || undefined })}>
                        <option value="">{t('flow.noProject')}</option>
                        {library.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                </label>}
                <label>{t('flow.proposalModal.action')}
                    <select className={select} value={action.type} onChange={e => setAction({ type: e.target.value as FlowAction['type'] })}>
                        <option value="add_to_existing_group" disabled={!library.groups.length}>{t('flow.editor.existingGroup')}</option>
                        <option value="add_to_or_create">{t('flow.proposalModal.actions.addToOrCreate')}</option>
                        <option value="create_group">{t('flow.proposalModal.actions.createGroup')}</option>
                    </select>
                </label>
            </div>
            {existing ? <label>{t('flow.editor.group')}
                <select className={select} required value={group?.id ?? ''} onChange={e => setAction({ targetGroupId: e.target.value })}>
                    <option value="">{t('flow.editor.selectGroup')}</option>
                    {library.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
            </label> : <label>{t('flow.editor.newGroupName')}
                <Input dir="auto" required value={action.newGroupName ?? ''} onChange={e => setAction({ newGroupName: e.target.value })} />
            </label>}
        </section>
    </div>;
}

export function cleanRule(rule: FlowRule) {
    const { name, description, conditions, conditionOperator, action } = rule;
    const { targetGroupId, newGroupName, projectId, ...shared } = action;
    return { name: name.trim(), description: description?.trim() ?? '', conditions, conditionOperator,
        action: action.type === 'add_to_existing_group' ? { ...shared, targetGroupId }
            : { ...shared, newGroupName: newGroupName?.trim(), projectId } };
}

export function RuleEditor({ rule, library, change, tabs, narrow, close, save }: Fields & {
    tabs: OpenPage[]; narrow: boolean; close: () => void; save: () => Promise<void>;
}) {
    const [busy, setBusy] = useState(false);
    const form = useRef<HTMLFormElement>(null);
    useEffect(() => { form.current?.querySelector('input')?.focus(); }, [rule.id, narrow]);
    const count = rule.conditions.every(c => c.value.trim()) ? tabs.filter(tab => testRule(rule, tab)).length : 0;
    const heading = t(rule.id ? 'flow.editor.editHeading' : 'flow.editor.createHeading');
    const body = <form ref={form} id="flow-edit" onSubmit={async e => {
        e.preventDefault();
        const error = validate(rule, library);
        if (error) return toast.error(error);
        setBusy(true);
        try { await save(); } finally { setBusy(false); }
    }}>
        <RuleFields rule={rule} library={library} change={change} />
        <p className="mt-4 text-xs text-text-muted" role="status">{t('flow.proposalModal.matchesOpenTabs', { count })}</p>
    </form>;
    const actions = <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={close}>{t('common.cancel')}</Button>
        <Button type="submit" form="flow-edit" disabled={busy}>{t(rule.id ? 'flow.editor.saveChanges' : 'flow.editor.createRule')}</Button>
    </div>;
    if (narrow) return <ModalTemplate open heading={heading} footer={actions} onOpenChange={open => !open && close()}>
        <ModalTemplateSection className="border-0 p-0">{body}</ModalTemplateSection>
    </ModalTemplate>;
    return <section className="flow-panel flow-editor" onKeyDown={event => { if (event.key === 'Escape') close(); }}>
        <div className="mb-4 flex items-center justify-between">
            <h2>{heading}</h2>
            <Button size="icon" variant="ghost" aria-label={t('common.close')} onClick={close}><X /></Button>
        </div>
        {body}
        <div className="sticky bottom-0 bg-bg-1 py-3">{actions}</div>
    </section>;
}
