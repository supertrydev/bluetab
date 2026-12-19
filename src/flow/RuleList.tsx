import { useEffect, useRef } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowRight, ArrowUp, Copy, CornerDownRight, Ellipsis, GripVertical, Pencil, Trash2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { t } from '@/i18n';
import { toast } from '@/components/Toast';
import type { FlowRule } from '@/types/flow';
import { FlowStorageService as store, type FlowOperationResult } from '@/utils/flow-storage';
import { Conditions, RuleIcon, Target, type Library } from './RuleSummary';
import { detectRuleConflicts } from './rules';

interface ListProps {
    rules: FlowRule[];
    library: Library;
    active?: string;
    edit: (rule: FlowRule) => void;
    remove: (rule: FlowRule) => void;
}

export async function report(operation: Promise<FlowOperationResult>, message?: string) {
    const result = await operation;
    if (!result.success) toast.error(t('flow.page.ruleUpdateFailed'));
    else if (message) toast.success(message);
    return result.success;
}

function duplicate(rule: FlowRule) {
    return report(store.createRule({
        name: t('flow.copyName', { name: rule.name }), description: rule.description,
        enabled: rule.enabled, priority: rule.priority, action: rule.action, conditionOperator: rule.conditionOperator,
        conditions: rule.conditions.map(condition => ({ ...condition, id: crypto.randomUUID() })),
    }, rule.id), t('flow.page.ruleDuplicated'));
}

function Row({ rules, library, active, edit, remove, index, blocked, move }: ListProps & {
    index: number; blocked?: number; move: (from: number, to: number) => void;
}) {
    const rule = rules[index];
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: rule.id });
    const selected = active === rule.id;
    const route = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (selected) route.current?.scrollIntoView({ block: 'nearest' });
    }, [selected, index]);
    return <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 2 : undefined }}
        className={`flow-row ${selected ? 'bg-primary-muted' : 'hover:bg-muted'} ${isDragging ? 'bg-bg-1 shadow-md' : ''}`}>
        <button ref={setActivatorNodeRef} {...attributes} {...listeners}
            className="relative flex min-h-11 touch-none items-center gap-1 text-xs text-text-muted cursor-grab"
            aria-label={t('flow.ruleCard.dragToReorder') + ' ' + rule.name}>
            <GripVertical size={15} /><span className={selected ? 'bg-primary text-white' : 'bg-bg-0'}>{index + 1}</span>
        </button>
        <button ref={route} className="flow-route" onClick={() => edit(rule)} aria-current={selected || undefined}>
            <span className="flex items-center gap-2 font-semibold">
                <RuleIcon rule={rule} /><span><bdi dir="auto">{rule.name}</bdi>
                    {(!rule.enabled || rule.isTemplate) && <small className="block font-normal text-text-muted">
                        {t(rule.enabled ? 'flow.ruleCard.templateBadge' : 'flow.paused')}
                    </small>}
                </span>
            </span>
            <Conditions rule={rule} />
            <span className="flow-target"><ArrowRight size={15} className="shrink-0 text-text-muted rtl:rotate-180" />
                <Target rule={rule} library={library} />
            </span>
        </button>
        <div className="flow-controls flex items-center gap-1">
            <Switch aria-label={rule.name} checked={rule.enabled} onCheckedChange={value => report(store.toggleRule(rule.id, value))} />
            <DropdownMenu>
                <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-8" aria-label={t('common.more') + ' ' + rule.name}><Ellipsis /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-w-64">
                    <DropdownMenuLabel className="break-words"><bdi dir="auto">{rule.name}</bdi>
                        <span className="block text-xs font-normal text-text-muted">{t('flow.ruleCard.triggeredCount', { count: rule.triggerCount ?? 0 })}</span>
                        {rule.description && <bdi className="block text-xs font-normal" dir="auto">{rule.description}</bdi>}
                    </DropdownMenuLabel>
                    <DropdownMenuItem onSelect={() => edit(rule)}><Pencil />{t('common.edit')}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void duplicate(rule)}><Copy />{t('flow.duplicate')}</DropdownMenuItem>
                    <DropdownMenuItem disabled={!index} onSelect={() => move(index, index - 1)}><ArrowUp />{t('flow.up')}</DropdownMenuItem>
                    <DropdownMenuItem disabled={index === rules.length - 1} onSelect={() => move(index, index + 1)}><ArrowDown />{t('flow.down')}</DropdownMenuItem>
                    <DropdownMenuItem className="text-danger" onSelect={() => remove(rule)}><Trash2 />{t('common.delete')}</DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
        {blocked && <span className="col-start-2 ms-7 flex items-center gap-1 text-xs text-warning">
            <TriangleAlert size={14} />{t('flow.blocked', { number: blocked })}
        </span>}
    </li>;
}

export function RuleList(props: ListProps) {
    const { rules } = props;
    const ids = rules.map(rule => rule.id);
    const conflicts = detectRuleConflicts(rules);
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
    const move = (from: number, to: number) => {
        if (from >= 0 && to >= 0 && from !== to) void report(store.reorderRules(arrayMove(ids, from, to)));
    };
    const announce = (id: string | number) => t('flow.winner', { number: ids.indexOf(String(id)) + 1 });
    return <section className="flow-list min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2 pt-1 text-[13px] text-text-muted">
            <h2 className="text-lg font-semibold text-text-strong">{t('flow.priority')}</h2>
            {t('flow.enabledCount', { on: rules.filter(rule => rule.enabled).length, total: rules.length })}
            <span className="ms-auto">{t('flow.first')}</span>
        </div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} accessibility={{
            screenReaderInstructions: { draggable: t('flow.keyboard') },
            announcements: {
                onDragStart: ({ active }) => announce(active.id),
                onDragOver: ({ over }) => over ? announce(over.id) : undefined,
                onDragEnd: ({ over }) => over ? announce(over.id) : t('common.cancel'),
                onDragCancel: () => t('common.cancel'),
            },
        }} onDragEnd={({ active, over }) => {
            if (over) move(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
        }}>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                <ol>{rules.map((rule, index) => <Row key={rule.id} {...props} index={index} blocked={conflicts.get(rule.id)} move={move} />)}</ol>
            </SortableContext>
        </DndContext>
        <p className="ms-5 mt-5 flex items-center gap-2 text-[13px] text-text-muted">
            <CornerDownRight size={16} className="rtl:rotate-180" />{t('flow.testPanel.noMatch')}
            <ArrowRight size={15} className="rtl:rotate-180" />{t('flow.fallback')}
        </p>
    </section>;
}
