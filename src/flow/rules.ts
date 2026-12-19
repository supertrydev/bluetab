import type { FlowCondition, FlowRule } from '@/types/flow';
import { testRule } from '@/services/flow-matcher';

export function openPages(tabs: (chrome.tabs.Tab & { lastAccessed?: number })[]) {
    return tabs.filter((tab): tab is chrome.tabs.Tab & { url: string; lastAccessed?: number } =>
        !!tab.url && /^https?:\/\//i.test(tab.url) && !tab.incognito)
        .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
}

export type OpenPage = ReturnType<typeof openPages>[number];

export function tryTab(rules: FlowRule[], address: string, title: string) {
    const value = address.trim();
    if (!value) return [];
    const url = /^[a-z][\w+.-]*:\/\//i.test(value) ? value : 'https://' + value;
    if (!URL.canParse(url)) return [];
    return rules.filter(rule => rule.enabled && testRule(rule, { url, title }));
}

export const isDomain = (condition: FlowCondition) => condition.type.startsWith('domain_');

function signature(rule: FlowRule) {
    return JSON.stringify([rule.conditionOperator ?? 'AND', rule.conditions.map(condition =>
        JSON.stringify([condition.type, condition.value, !!condition.negate, !isDomain(condition) && !!condition.caseSensitive])
    ).sort()]);
}

// Identical rules and an earlier domain-only rule covering a stricter AND rule.
// Only say "blocked" when the second rule cannot win.
export function detectRuleConflicts(rules: FlowRule[]) {
    const blocked = new Map<string, number>();
    const signatures = rules.map(signature);
    rules.forEach((rule, index) => {
        if (!rule.enabled || !rule.conditions.length) return;
        const blocker = rules.findIndex((earlier, i) => {
            if (i >= index || !earlier.enabled) return false;
            if (signatures[i] === signatures[index]) return true;
            const domain = earlier.conditions[0];
            if (earlier.conditions.length !== 1 || !isDomain(domain) || domain.negate
                || (rule.conditionOperator === 'OR' && rule.conditions.length > 1)) return false;
            const base = domain.value.toLowerCase().replace(/^www\./, '');
            return rule.conditions.some(condition => {
                if (!isDomain(condition) || condition.negate) return false;
                const host = condition.value.toLowerCase().replace(/^www\./, '');
                return domain.type === 'domain_contains'
                    ? host === base || host.endsWith('.' + base)
                    : condition.type === 'domain_equals' && host === base;
            });
        });
        if (blocker >= 0) blocked.set(rule.id, blocker + 1);
    });
    return blocked;
}
