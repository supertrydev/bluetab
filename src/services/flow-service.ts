/**
 * FlowService
 *
 * WHY: Process tabs through Flow automation rules
 * WHAT: URL matching, rule execution, group assignment
 * HOW: Called when tabs are saved, matches conditions and executes actions
 * NOT: Does not handle storage (use FlowStorageService), does not handle UI
 */

import {
    FlowRule,
    FlowCondition,
    FlowExecutionResult,
    FlowProcessResult,
} from '../types/flow';
import type { TabItem, TabGroup } from '../types/models';
import { FlowStorageService } from '../utils/flow-storage';
import { Storage } from '../utils/storage';
import * as AuthState from '../utils/auth-state';
import { testRule, matchesCondition } from './flow-matcher';
import { createRouter } from './flow-routing';
import { makeSafeUserRegex } from '../utils/safe-regex';

export class FlowService {
    /**
     * Process tabs through Flow rules
     * Stage group changes in the working list supplied by the save operation
     */
    static async processTabs(
        tabs: TabItem[],
        groups: TabGroup[]
    ): Promise<FlowProcessResult> {
        const results: FlowExecutionResult[] = [];
        const groupsCreated: string[] = [];
        const groupsModified: string[] = [];
        const warnings: string[] = [];

        try {
            // Check if user has Pro subscription
            const authState = await AuthState.getAuthState();
            if (!authState.isPro) {
                return {
                    success: true,
                    processed: 0,
                    matched: 0,
                    results: [],
                    groupsCreated: [],
                    groupsModified: [],
                    warnings: ['Flow requires Pro subscription']
                };
            }

            // Get Flow settings
            const settings = await FlowStorageService.getFlowSettings();

            // Check if Flow is enabled
            if (!settings.enabled) {
                return {
                    success: true,
                    processed: 0,
                    matched: 0,
                    results: [],
                    groupsCreated: [],
                    groupsModified: [],
                    warnings: ['Flow is disabled']
                };
            }

            // Get enabled rules sorted by priority
            const rules = settings.rules.filter(rule => rule.enabled).sort((a, b) => a.priority - b.priority);
            const projects = rules.some(rule => rule.action.projectId) ? await Storage.getProjects() : [];
            const route = createRouter(groups, projects);
            const additions = new Map<TabGroup, TabItem[]>();
            const matches: string[] = [];
            for (const tab of tabs) {
                const rule = rules.find(candidate => testRule(candidate, tab));
                const info = { tabId: tab.id, tabUrl: tab.url };
                if (!rule) {
                    results.push({ ...info, success: true, actionTaken: 'no_match' });
                    continue;
                }
                const match = { ...info, matchedRuleId: rule.id, matchedRuleName: rule.name };
                const target = route(rule);
                if (!target) {
                    results.push({ ...match, success: false, error: 'Target group not found' });
                    continue;
                }
                const { group, created } = target;
                const items = additions.get(group) ?? [];
                items.push({ ...tab, groupId: group.id });
                additions.set(group, items);
                matches.push(rule.id);
                results.push({ ...match, success: true, targetGroupId: group.id, targetGroupName: group.name,
                    actionTaken: created ? 'created_group' : 'added_to_group' });
            }
            // The caller holds the groups lock. Only stage changes in its working list.
            for (const [group, added] of additions) {
                const updated = { ...group, tabs: [...group.tabs, ...added], modified: Date.now() };
                const index = groups.indexOf(group);
                if (index < 0) {
                    groups.push(updated);
                    groupsCreated.push(group.id);
                } else {
                    groups[index] = updated;
                    groupsModified.push(group.id);
                }
            }
            if (rules.length) await FlowStorageService.updateStats(tabs.length, matches);
            else warnings.push('No enabled rules');
            const matchedCount = matches.length;

            return {
                success: true,
                processed: tabs.length,
                matched: matchedCount,
                results,
                groupsCreated,
                groupsModified,
                warnings: warnings.length > 0 ? warnings : undefined
            };
        } catch (error) {
            console.error('[BlueTab][FlowService] Failed to process tabs:', error);
            return {
                success: false,
                processed: 0,
                matched: 0,
                results,
                groupsCreated: [],
                groupsModified: [],
                error: error instanceof Error ? error.message : 'Failed to process tabs'
            };
        }
    }

    static matchesRule(url: string, rule: FlowRule, title = '') {
        return testRule(rule, { url, title });
    }

    static matchesCondition = matchesCondition;

    /**
     * Test a URL against all rules (for UI preview)
     */
    static async testUrl(url: string, title: string = ''): Promise<{
        success: boolean;
        matchedRule?: FlowRule;
        wouldCreateGroup?: string;
        wouldAddToGroup?: string;
        error?: string;
    }> {
        try {
            const rules = await FlowStorageService.getEnabledRules();
            const matchedRule = rules.find(rule => this.matchesRule(url, rule, title));

            if (!matchedRule) {
                return { success: true };
            }

            const result: {
                success: boolean;
                matchedRule?: FlowRule;
                wouldCreateGroup?: string;
                wouldAddToGroup?: string;
            } = {
                success: true,
                matchedRule
            };

            // Determine what would happen
            const { action } = matchedRule;
            if (action.type === 'create_group') {
                result.wouldCreateGroup = action.newGroupName || matchedRule.name;
            } else if (action.type === 'add_to_existing_group' && action.targetGroupId) {
                const groups = await Storage.get<TabGroup[]>('groups') || [];
                const targetGroup = groups.find(g => g.id === action.targetGroupId);
                if (targetGroup) {
                    result.wouldAddToGroup = targetGroup.name;
                }
            } else if (action.type === 'add_to_or_create') {
                const groupName = action.newGroupName || matchedRule.name;
                const groups = await Storage.get<TabGroup[]>('groups') || [];
                const existingGroup = groups.find(g => g.name.toLowerCase() === groupName.toLowerCase());
                if (existingGroup) {
                    result.wouldAddToGroup = existingGroup.name;
                } else {
                    result.wouldCreateGroup = groupName;
                }
            }

            return result;
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Test failed'
            };
        }
    }

    /**
     * Get matching rule for a URL (first match by priority)
     */
    static async getMatchingRule(url: string, title: string = ''): Promise<FlowRule | null> {
        const rules = await FlowStorageService.getEnabledRules();
        return rules.find(rule => this.matchesRule(url, rule, title)) || null;
    }

    /**
     * Validate a condition value (for UI validation)
     */
    static validateCondition(condition: FlowCondition): { valid: boolean; error?: string } {
        if (!condition.value || condition.value.trim() === '') {
            return { valid: false, error: 'Value cannot be empty' };
        }

        if (condition.type === 'url_matches_regex' || condition.type === 'title_matches_regex') {
            try {
                if (!makeSafeUserRegex(condition.value)) {
                    throw new Error('Unsafe regular expression');
                }
            } catch {
                return { valid: false, error: 'Invalid regular expression' };
            }
        }

        if (condition.type === 'domain_equals' || condition.type === 'domain_contains') {
            // Basic domain validation
            const domainRegex = /^[a-zA-Z0-9][a-zA-Z0-9-_.]*[a-zA-Z0-9]$/;
            if (!domainRegex.test(condition.value.replace(/^www\./, ''))) {
                return { valid: false, error: 'Invalid domain format' };
            }
        }

        return { valid: true };
    }
}
