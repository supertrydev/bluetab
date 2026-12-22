/**
 * FlowStorageService
 *
 * WHY: Manage Flow rules persistence in chrome.storage.local
 * WHAT: CRUD operations for FlowSettings and FlowRules
 * HOW: Uses Storage utility class, follows ArchiveStorageService pattern
 */

import {
    FlowSettings,
    FlowRule,
    FlowTemplate,
    getDefaultFlowSettings
} from '../types/flow';
import { Storage } from './storage';

export interface FlowOperationResult {
    success: boolean;
    error?: string;
}

export interface FlowRuleCreateResult extends FlowOperationResult {
    ruleId?: string;
    rule?: FlowRule;
}

export interface FlowTemplateImportResult extends FlowOperationResult {
    rulesCreated: number;
    ruleIds: string[];
}

export class FlowStorageService {
    private static readonly STORAGE_KEY = 'flowSettings';

    static async getFlowSettings(strict = false): Promise<FlowSettings> {
        const stored = await Storage.get<FlowSettings>(this.STORAGE_KEY, { throwOnError: strict });
        return { ...getDefaultFlowSettings(), ...stored };
    }

    private static async change(edit: (settings: FlowSettings) => void): Promise<FlowOperationResult> {
        try {
            await Storage.atomicUpdate<FlowSettings>(this.STORAGE_KEY, current => {
                const next = { ...getDefaultFlowSettings(), ...current };
                edit(next);
                return next;
            }, null, { throwOnError: true });
            return { success: true };
        } catch (error) {
            return { success: false, error: String(error) };
        }
    }

    static async getRules() {
        return (await this.getFlowSettings()).rules;
    }

    static async getEnabledRules() {
        return (await this.getRules()).filter(rule => rule.enabled).sort((a, b) => a.priority - b.priority);
    }

    static async getRule(ruleId: string) {
        return (await this.getRules()).find(rule => rule.id === ruleId) ?? null;
    }

    static async createRule(
        data: Omit<FlowRule, 'id' | 'created' | 'modified'>,
        afterId?: string,
    ): Promise<FlowRuleCreateResult> {
        const now = Date.now();
        const rule = { ...data, id: crypto.randomUUID(), created: now, modified: now, triggerCount: 0 };
        const result = await this.change(({ rules }) => {
            rules.sort((a, b) => a.priority - b.priority);
            const after = rules.findIndex(item => item.id === afterId);
            rules.splice(after < 0 ? rules.length : after + 1, 0, rule);
            rules.forEach((item, index) => { item.priority = index; });
        });
        return result.success ? { ...result, rule, ruleId: rule.id } : result;
    }

    static updateRule(id: string, updates: Partial<Omit<FlowRule, 'id' | 'created'>>) {
        return this.change(({ rules }) => {
            const rule = rules.find(item => item.id === id);
            if (!rule) throw new Error('Rule not found');
            Object.assign(rule, updates, { modified: Date.now() });
        });
    }

    static deleteRule(id: string) {
        return this.change(({ rules }) => {
            const index = rules.findIndex(item => item.id === id);
            if (index < 0) throw new Error('Rule not found');
            rules.splice(index, 1);
        });
    }

    static toggleRule(id: string, enabled: boolean) {
        return this.updateRule(id, { enabled });
    }

    static reorderRules(ids: string[]) {
        return this.change(settings => {
            const byId = new Map(settings.rules.map(rule => [rule.id, rule]));
            if (ids.length !== settings.rules.length || new Set(ids).size !== ids.length) throw new Error('Rules changed');
            settings.rules = ids.map((id, priority) => {
                const rule = byId.get(id);
                if (!rule) throw new Error('Rules changed');
                return rule.priority === priority ? rule : { ...rule, priority, modified: Date.now() };
            });
        });
    }

    static async importTemplate(template: FlowTemplate): Promise<FlowTemplateImportResult> {
        const ruleIds: string[] = [];
        const result = await this.change(({ rules }) => {
            const now = Date.now();
            let priority = rules.reduce((max, rule) => Math.max(max, rule.priority), -1);
            for (const data of template.rules) {
                const id = crypto.randomUUID();
                rules.push({ ...data, id, created: now, modified: now, isTemplate: true,
                    templateId: template.id, priority: ++priority, triggerCount: 0 });
                ruleIds.push(id);
            }
        });
        return { ...result, rulesCreated: result.success ? ruleIds.length : 0, ruleIds: result.success ? ruleIds : [] };
    }

    static async isTemplateImported(id: string) {
        return (await this.getRules()).some(rule => rule.templateId === id);
    }

    static removeTemplateRules(id: string) {
        return this.change(settings => { settings.rules = settings.rules.filter(rule => rule.templateId !== id); });
    }

    static toggleFlow(enabled: boolean) {
        return this.change(settings => { settings.enabled = enabled; });
    }

    static showRuleTest(show: boolean) {
        return this.change(settings => { settings.showRuleTest = show; });
    }

    static async updateStats(processedCount: number, matches: string[] = []): Promise<void> {
        const counts = new Map<string, number>();
        for (const id of matches) counts.set(id, (counts.get(id) ?? 0) + 1);
        const result = await this.change(settings => {
            const now = Date.now();
            if (processedCount) {
                settings.executionCount += processedCount;
                settings.lastExecuted = now;
            }
            for (const rule of settings.rules) {
                const count = counts.get(rule.id);
                if (!count) continue;
                rule.triggerCount = (rule.triggerCount ?? 0) + count;
                rule.lastTriggered = now;
            }
        });
        if (!result.success) console.error('[Bluetab] Flow stats:', result.error);
    }

    static incrementRuleTrigger(ruleId: string) {
        return this.updateStats(0, [ruleId]);
    }

    static clearAll() {
        return this.change(settings => {
            delete settings.showRuleTest;
            delete settings.lastExecuted;
            Object.assign(settings, getDefaultFlowSettings());
        });
    }
}
