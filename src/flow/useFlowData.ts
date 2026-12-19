import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ManagerWidthContext } from '@/hooks/manager-width';
import { Storage } from '@/utils/storage';
import { FlowStorageService } from '@/utils/flow-storage';
import type { FlowSettings } from '@/types/flow';
import type { TabGroup, Project } from '@/types/models';
import { openPages, type OpenPage } from './rules';
import type { Library } from './RuleSummary';

export function useNarrow() {
    const width = useContext(ManagerWidthContext);
    const [windowWidth, setWidth] = useState(window.innerWidth);
    useEffect(() => {
        const resize = () => setWidth(window.innerWidth);
        window.addEventListener('resize', resize);
        return () => window.removeEventListener('resize', resize);
    }, []);
    return (width ?? windowWidth) < 1000;
}

export function useFlowData(isPro: boolean) {
    const [settings, setSettings] = useState<FlowSettings>();
    const [library, setLibrary] = useState<Library>({ groups: [], projects: [] });
    const [tabs, setTabs] = useState<OpenPage[]>([]);
    const [failed, setFailed] = useState(false);
    const revision = useRef(0);

    const refresh = useCallback(async () => {
        const request = ++revision.current;
        try {
            const [flow, groups, projects] = await Promise.all([
                isPro ? FlowStorageService.getFlowSettings(true) : undefined,
                isPro ? Storage.get<TabGroup[]>('groups', { throwOnError: true }) : null,
                Storage.get<Project[]>('projects', { throwOnError: true }),
            ]);
            if (request !== revision.current) return;
            setSettings(flow && { ...flow, rules: [...flow.rules].sort((a, b) => a.priority - b.priority) });
            setLibrary({ groups: groups ?? [], projects: projects ?? [] });
            setFailed(false);
        } catch {
            if (request === revision.current) setFailed(true);
        }
    }, [isPro]);

    useEffect(() => {
        void refresh();
        const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
            if (changes.flowSettings || changes.groups || changes.projects) void refresh();
        };
        chrome.storage.local.onChanged.addListener(changed);
        return () => chrome.storage.local.onChanged.removeListener(changed);
    }, [refresh]);

    useEffect(() => {
        if (!isPro) return;
        let timer: number;
        const load = () => {
            clearTimeout(timer);
            timer = window.setTimeout(() => {
                void chrome.tabs.query({}).then(openPages).then(setTabs).catch(() => setTabs([]));
            }, 100);
        };
        load();
        chrome.tabs.onUpdated.addListener(load);
        chrome.tabs.onActivated.addListener(load);
        chrome.tabs.onRemoved.addListener(load);
        window.addEventListener('focus', load);
        return () => {
            clearTimeout(timer);
            chrome.tabs.onUpdated.removeListener(load);
            chrome.tabs.onActivated.removeListener(load);
            chrome.tabs.onRemoved.removeListener(load);
            window.removeEventListener('focus', load);
        };
    }, [isPro]);

    return { settings, library, tabs, failed, refresh };
}
