import { ArrowRight, FlaskConical, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ModalTemplate } from '@/components/ui/modal-template';
import { t } from '@/i18n';
import { isolateBidi } from '@/i18n/bidi';
import { extractDomain } from '@/utils/normalize';
import type { FlowRule } from '@/types/flow';
import { SiteIcon, Target, type Library } from './RuleSummary';
import type { OpenPage } from './rules';

export function TryPanel({ library, rules, matches, tabs, sample, change, narrow, close, edit }: {
    library: Library; rules: FlowRule[]; matches: FlowRule[]; tabs: OpenPage[];
    sample: { url: string; title: string }; change: (sample: { url: string; title: string }) => void;
    narrow: boolean; close: () => void; edit: (rule: FlowRule) => void;
}) {
    const [winner, ...others] = matches;
    const heading = t('flow.testPanel.title');
    const number = (rule: FlowRule) => rules.indexOf(rule) + 1;
    const body = <>
        <form className="mt-3 grid grid-cols-[1fr_auto] items-end gap-3 text-xs" onSubmit={e => {
            e.preventDefault();
            if (winner) document.querySelector('.flow-route[aria-current]')?.scrollIntoView({ block: 'nearest' });
        }}>
            <label className="col-span-2">{t('flow.address')}
                <Input className="mt-1" required dir="ltr" value={sample.url} onChange={e => change({ ...sample, url: e.target.value })} />
            </label>
            <label className="min-w-0">{t('flow.testPanel.titlePlaceholder')}
                <Input className="mt-1" dir="auto" value={sample.title} onChange={e => change({ ...sample, title: e.target.value })} />
            </label>
            <Button type="submit">{t('flow.test')}</Button>
        </form>
        {sample.url.trim() && <div role="status" className="mt-4 rounded-xl bg-primary-muted p-4 text-xs text-text-muted">
            {winner ? <>
                <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                        {t('flow.winner', { number: number(winner) })} · <bdi dir="auto">{winner.name}</bdi>
                        <div className="mt-1 flex items-baseline gap-2 text-lg text-primary">
                            <ArrowRight size={16} className="shrink-0 rtl:rotate-180" /><Target rule={winner} library={library} detail />
                        </div>
                    </div>
                    <Button size="icon" variant="ghost" aria-label={t('flow.editor.editHeading')} onClick={() => edit(winner)}><Pencil /></Button>
                </div>
                {!!others.length && <div className="mt-3 border-t border-field pt-2">
                    {t('flow.also', { names: others.map(rule => isolateBidi('#' + number(rule) + ' ' + rule.name)).join(', ') })}
                </div>}
            </> : <span>{t('flow.testPanel.noMatch')} → {t('flow.fallback')}</span>}
        </div>}
        {tabs.length > 0 && <div className="mt-6">
            <h3 className="mb-2 text-base font-semibold">{t('flow.openTabs')}</h3>
            <div className="max-h-60 overflow-auto">{tabs.slice(0, 20).map(tab => {
                const domain = extractDomain(tab.url);
                const selected = tab.url === sample.url && (tab.title ?? '') === sample.title;
                return <button key={tab.id} type="button" aria-pressed={selected}
                    className={`flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-start text-[13px] ${selected ? 'bg-primary-muted text-primary' : 'hover:bg-muted'}`}
                    onClick={() => change({ url: tab.url, title: tab.title ?? '' })}>
                    <SiteIcon domain={domain} favicon={tab.favIconUrl} size={16} />
                    <span className="min-w-0"><bdi dir="auto" className="block truncate font-medium">{tab.title || domain}</bdi>
                        <bdi dir="ltr" className="block truncate text-xs text-text-muted">{domain}</bdi></span>
                </button>;
            })}</div>
        </div>}
    </>;
    if (narrow) return <ModalTemplate open heading={heading} titleIcon={<FlaskConical size={18} />} onOpenChange={open => !open && close()}>{body}</ModalTemplate>;
    return <section className="flow-panel">
        <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2"><FlaskConical size={18} />{heading}</h2>
            <Button size="icon" variant="ghost" aria-label={t('common.close')} onClick={close}><X /></Button>
        </div>
        {body}
    </section>;
}
