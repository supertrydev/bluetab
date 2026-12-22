import { Fragment, useState } from 'react';
import { Folder, FolderPlus, Globe } from 'lucide-react';
import { FLOW_TEMPLATES } from '@/config/flow-templates';
import { getLocaleTag, t } from '@/i18n';
import { IS_FIREFOX } from '@/platform/browser-target';
import { siteFaviconUrl } from '@/platform/extension-platform';
import { isEmbeddedStatsIcon } from '@/platform/stats-icon';
import { existingTarget } from '@/services/flow-routing';
import type { FlowCondition, FlowRule } from '@/types/flow';
import type { Project, TabGroup } from '@/types/models';
import { isDomain } from './rules';

export interface Library {
    groups: TabGroup[];
    projects: Project[];
}

const brands = new Map<string, string>([
    ...FLOW_TEMPLATES.map(template => [template.rules[0].conditions[0].value, template.platform] as const),
    ['amazon.com', 'amazon'], ['notion.so', 'notion'], ['linear.app', 'linear'],
]);

/** Only icons the browser already has: nothing is requested from the site. */
function localIcon(domain: string, favicon?: string) {
    if (isEmbeddedStatsIcon(favicon)) return favicon;
    return !IS_FIREFOX && domain.includes('.') ? siteFaviconUrl('https://' + domain, 32) : undefined;
}

export function SiteIcon({ domain = '', favicon, size = 20 }: { domain?: string; favicon?: string; size?: number }) {
    const [failed, setFailed] = useState<string>();
    const host = domain.toLowerCase().split('.').slice(-2).join('.');
    const icon = brands.get(domain) ?? brands.get(host);
    const src = icon ? undefined : localIcon(domain, favicon);
    if (src && src !== failed) return <img src={src} alt="" width={size} height={size} className="shrink-0" onError={() => setFailed(src)} />;
    if (!icon) return <Globe size={size} className="shrink-0 text-text-muted" />;
    const color = icon === 'linear' ? '#666ee6' : FLOW_TEMPLATES.find(template => template.platform === icon)?.color;
    const asset = chrome.runtime.getURL(`src/assets/brand-icons/${icon}.svg`);
    return <span aria-hidden className="shrink-0" style={{ width: size, height: size,
        mask: `url("${asset}") center / contain no-repeat`,
        background: ['github', 'notion', 'x', 'tiktok'].includes(icon) ? 'var(--text-strong)' : color }} />;
}

export function RuleIcon({ rule }: { rule: FlowRule }) {
    return <SiteIcon domain={rule.conditions.find(isDomain)?.value} />;
}

/** The sentence around the value, so every language keeps its own word order. */
function conditionParts(condition: FlowCondition, first: boolean) {
    const gap = '\u0000';
    const sentence = (condition.negate ? t('flow.ruleCard.not') + ' ' : '')
        + t('flow.summary.' + condition.type, { value: gap });
    const [before, after = ''] = sentence.split(gap);
    return [first ? before.charAt(0).toLocaleUpperCase(getLocaleTag()) + before.slice(1) : before, after];
}

export function Conditions({ rule }: { rule: FlowRule }) {
    return <span className="flow-conditions text-xs text-text-muted">
        {rule.conditions.map((condition, i) => {
            const [before, after] = conditionParts(condition, i === 0);
            return <Fragment key={condition.id}>
            {i > 0 && ' ' + t(rule.conditionOperator === 'OR' ? 'flow.or' : 'flow.and') + ' '}
            {before}
            <bdi dir={condition.type.startsWith('title_') ? 'auto' : 'ltr'} className="font-medium text-text-strong">{condition.value}</bdi>
            {after}
            {!isDomain(condition) && condition.caseSensitive && ' (' + t('flow.case') + ')'}
            </Fragment>;
        })}
    </span>;
}

export function Target({ rule, library, detail }: { rule: FlowRule; library: Library; detail?: boolean }) {
    const group = existingTarget(rule, library.groups);
    const missing = !group && rule.action.type === 'add_to_existing_group';
    const name = missing && detail ? t('flow.fallback') : missing ? t('flow.ruleCard.unknownGroup') : group?.name || rule.action.newGroupName || rule.name;
    const project = library.projects.find(p => p.id === (group ? group.projectId : rule.action.projectId));
    const Icon = group ? Folder : FolderPlus;
    return <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-semibold">
            <Icon size={16} className="shrink-0 fill-current/10 text-primary" style={{ color: group?.color || rule.action.groupColor }} />
            <bdi dir="auto">{name}</bdi>
        </span>
        {detail && <span className="text-xs text-text-muted"><bdi dir="auto">{project?.name ?? t('flow.noProject')}</bdi></span>}
    </span>;
}
