import { listenForBrainDumpShortcut } from '@/services/own-page-brain-dump';
import { ManagerSidePanel } from '@/options/components/ManagerSidePanel';
import { StrictMode, useState, useEffect, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { LocaleDirectionProvider } from '@/components/LocaleDirectionProvider';
import { AppSidebar } from '../components/app-sidebar';
import { textSizeService } from '../utils/TextSizeService';
import {
    SidebarProvider,
    SidebarInset,
    SidebarTrigger,
} from '../components/ui/sidebar';
import { Separator } from '../components/ui/separator';
import { Button } from '../components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ModalTemplate } from '@/components/ui/modal-template';
import { ThemeToggle } from '@/components/ThemeToggle';
import { FlowStorageService as store } from '@/utils/flow-storage';
import { Storage } from '@/utils/storage';
import { hasHistoryPermission, requestHistoryPermission } from '@/services/history-permission';
import { FLOW_TEMPLATES } from '@/config/flow-templates';
import type { FlowRule, FlowTemplate } from '@/types/flow';
import { Toaster, toast } from '@/components/Toast';
import { initI18n, reloadOnLanguageChange, setDocumentTitle, t } from '@/i18n';
import { useDirection } from '@radix-ui/react-direction';
import { useAuth } from '@/components/auth/useAuth';
import { UpgradeToProButton } from '@/components/auth/UpgradeToProButton';
import { ArrowDown, FlaskConical, LayoutTemplate, Play, Plus, RefreshCw, Settings2, Sparkles, Zap } from 'lucide-react';
import { FlowProposalModal } from './FlowProposalModal';
import { RuleEditor, blankRule, cleanRule, useUnsaved } from './RuleEditor';
import { RuleList, report } from './RuleList';
import { Conditions, RuleIcon, SiteIcon, Target } from './RuleSummary';
import { TryPanel } from './TryPanel';
import { SavedPreview } from './SavedPreview';
import { useFlowData, useNarrow } from './useFlowData';
import { tryTab } from './rules';
import '../styles/tailwind.css';
import '../styles/options-layout.css';
import './flow.css';

function localizedTemplate(template: FlowTemplate) {
    const label = (name: string) => t('flow.kinds.' + name.slice(template.name.length + 1));
    const rules = template.rules.map(rule => {
        const name = template.name + ' ' + label(rule.name);
        return { ...rule, name, description: undefined, action: {
            ...rule.action, newGroupName: template.name + ' ' + label(rule.action.newGroupName!),
        } };
    });
    return { ...template, rules, description: template.rules.map(rule => label(rule.name)).join(' · ') };
}

function Templates({ rules, starters = false, remove }: {
    rules: FlowRule[]; starters?: boolean; remove: (template: FlowTemplate) => void;
}) {
    const templates = starters ? ['github', 'youtube', 'linkedin'].map(id => FLOW_TEMPLATES.find(item => item.id === id)!) : FLOW_TEMPLATES;
    return <div className="divide-y divide-border">{templates.map(localizedTemplate).map(template => {
        const imported = rules.some(rule => rule.templateId === template.id);
        return <div key={template.id} className="flex items-center gap-3 py-3">
            <SiteIcon domain={template.rules[0].conditions[0].value} />
            <div className="min-w-0 grow text-sm font-semibold"><bdi dir="auto">{template.name}</bdi>
                <p className="text-xs font-normal text-text-muted">{template.description}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => imported ? remove(template)
                : report(store.importTemplate(template), t('flow.page.templateAdded', { name: template.name }))}>
                {imported ? t('common.remove') : <><Plus />{t('common.add')} {template.rules.length}</>}
            </Button>
        </div>;
    })}</div>;
}

function Example({ pro, edit, browse }: { pro: boolean; edit: (rule: FlowRule) => void; browse: () => void }) {
    const example = { ...blankRule(), name: t('flow.pullRequests'),
        conditions: [{ id: 'host', type: 'domain_equals' as const, value: 'github.com' },
            { id: 'path', type: 'path_contains' as const, value: '/pull/' }],
        action: { type: 'add_to_or_create' as const, newGroupName: t('flow.review') } };
    if (!pro) return <section className="mt-10">
        <h2 className="text-lg font-semibold">{t('flow.page.proTitle')}</h2>
        <p className="mt-1 text-sm text-text-muted">{t('flow.page.noRulesDescription')}</p>
        <div className="flow-split my-6">
            <div>
                <h3 className="mb-3 text-sm font-semibold">{t('flow.example')}</h3>
                <div className="flex items-center gap-3 rounded-2xl bg-primary-muted p-4">
                    <span className="rounded-full bg-primary px-2 py-1 text-xs text-white">1</span>
                    <RuleIcon rule={example} />
                    <div className="text-sm"><strong>{example.name}</strong><div><Conditions rule={example} /></div></div>
                </div>
            </div>
            <div className="space-y-3 rounded-[20px] border border-border bg-bg-1 p-6 text-sm">
                <h3 className="flex items-center gap-2 font-semibold"><FlaskConical size={18} />{t('flow.testPanel.title')}</h3>
                <bdi dir="ltr">github.com/example/repo/pull/42</bdi>
                <div className="rounded-xl bg-primary-muted p-4">
                    <p className="mb-2 text-xs text-text-muted">{t('flow.winner', { number: 1 })} · {example.name}</p>
                    <Target rule={example} library={{ groups: [], projects: [] }} />
                </div>
            </div>
        </div>
        <UpgradeToProButton aria-label={t('flow.page.upgrade')} />
    </section>;
    return <section className="rounded-[20px] border border-border bg-bg-1 p-5 sm:p-8">
        <h2 className="text-lg font-semibold">{t('flow.page.noRules')}</h2>
        <p className="mt-2 text-sm text-text-muted">{t('flow.page.noRulesDescription')}</p>
        <div className="my-5 space-y-3 rounded-2xl bg-bg-0 p-6 text-sm">
            <div className="flex items-center gap-2"><RuleIcon rule={example} />
                <div><strong>{example.name}</strong><div><Conditions rule={example} /></div></div>
            </div>
            <ArrowDown size={22} />
            <Target rule={example} library={{ groups: [], projects: [] }} />
        </div>
        <div className="flex flex-wrap gap-2">
            <Button onClick={() => edit(example)}><Plus />{t('flow.useExample')}</Button>
            <Button variant="outline" onClick={() => edit(blankRule())}>{t('flow.scratch')}</Button>
        </div>
        <h3 className="mt-7 font-semibold">{t('flow.startTemplate')}</h3>
        <Templates rules={[]} starters remove={browse} />
        <Button variant="link" className="w-full" onClick={browse}>{t('flow.allTemplates', { count: FLOW_TEMPLATES.length })}</Button>
    </section>;
}

type Dialog = 'settings' | 'templates' | 'ai' | 'saved';

function FlowPage() {
    const direction = useDirection();
    const { isPro, isLoading } = useAuth();
    const { settings, library, tabs, failed, refresh } = useFlowData(isPro);
    const narrow = useNarrow();
    const [dialog, setDialog] = useState<Dialog>();
    const [testOpen, setTestOpen] = useState(false);
    const [sample, setSample] = useState({ url: '', title: '' });
    const [draft, setDraft] = useState<FlowRule>();
    const [dirty, setDirty] = useState(false);
    const discard = useUnsaved(dirty);
    const [historyPermissionGranted, setHistoryPermissionGranted] = useState(false);
    const [sidebarOpen, setSidebarOpen] = useState<boolean | null>(null);

    useEffect(() => {
        Storage.get<boolean>('bluetab_sidebar_open').then((saved) => {
            setSidebarOpen(saved ?? true);
        });
    }, []);

    const refreshAIHistoryAccess = useCallback(async () => {
        const historyGranted = await hasHistoryPermission();
        setHistoryPermissionGranted(historyGranted);
    }, []);

    // Check history permission for the AI entrypoint.
    useEffect(() => {
        if (!isPro) {
            setHistoryPermissionGranted(false);
            return;
        }
        void refreshAIHistoryAccess();
    }, [isPro, refreshAIHistoryAccess]);

    const handleOpenProposalModal = useCallback(() => {
        void (async () => {
            const permissionGranted =
                historyPermissionGranted === true ? true : await requestHistoryPermission().catch(() => false);

            setHistoryPermissionGranted(permissionGranted);

            if (!permissionGranted) {
                toast.error(t('flow.page.historyAccessRequired'));
                return;
            }

            void refreshAIHistoryAccess();
            setDialog('ai');
        })();
    }, [historyPermissionGranted, refreshAIHistoryAccess]);

    const handleSidebarOpenChange = (open: boolean) => {
        setSidebarOpen(open);
        Storage.set('bluetab_sidebar_open', open);
    };

    const handleSelectProject = (projectId: string | null) => {
        if (projectId) {
            window.location.href = chrome.runtime.getURL(`src/options/index.html#project=${projectId}`);
        } else {
            window.location.href = chrome.runtime.getURL('src/options/index.html');
        }
    };

    function edit(rule?: FlowRule) {
        if (!discard()) return;
        setDraft(rule);
        setDirty(false);
        setTestOpen(false);
    }

    async function save() {
        if (!draft) return;
        const changes = cleanRule(draft);
        const saved = draft.id
            ? await report(store.updateRule(draft.id, changes), t('flow.page.ruleUpdated'))
            : await report(store.createRule({ ...changes, enabled: true, priority: rules.length }), t('flow.page.ruleCreated'));
        if (saved) {
            setDirty(false);
            setDraft(undefined);
        }
    }

    function remove(item: FlowRule | FlowTemplate) {
        const template = 'rules' in item;
        if (!window.confirm(t('flow.remove', { name: item.name }))) return;
        const active = draft && (template ? draft.templateId === item.id : draft.id === item.id);
        if (active && !discard()) return;
        void report(template ? store.removeTemplateRules(item.id) : store.deleteRule(item.id),
            t(template ? 'flow.page.templateRemoved' : 'flow.page.ruleDeleted')).then(ok => {
            if (active && ok) {
                setDraft(undefined);
                setDirty(false);
            }
        });
    }

    const close = () => setDialog(undefined);
    const rules = settings?.rules ?? [];
    const matches = settings?.enabled ? tryTab(rules, sample.url, sample.title) : [];
    const showTest = narrow ? testOpen : settings?.showRuleTest !== false;
    const toggleTest = (open: boolean) => {
        if (narrow) setTestOpen(open);
        else void report(store.showRuleTest(open));
    };
    const master = settings && <Switch checked={settings.enabled} aria-label={t('flow.sort')}
        onCheckedChange={value => report(store.toggleFlow(value), t(value ? 'flow.page.enabledToast' : 'flow.page.disabledToast'))} />;
    const browse = () => setDialog('templates');

    if (sidebarOpen === null) return null;
    return <SidebarProvider open={sidebarOpen} onOpenChange={handleSidebarOpenChange}>
        <AppSidebar activePage="flow" projects={library.projects} onSelectProject={handleSelectProject}
            onCreateProject={() => { window.location.href = chrome.runtime.getURL('src/options/index.html#action=create-project'); }} />
        <SidebarInset className="min-w-0 bg-bg-0 text-text-strong">
            <header className="sticky top-0 z-40 flex h-16 items-center gap-2 border-b border-border-glass bg-glass-bg px-3 backdrop-blur-md sm:px-5">
                <SidebarTrigger /><Separator orientation="vertical" className="mx-2 hidden h-4 sm:block" />
                <Zap className="size-5 text-primary" />
                <div className="me-auto">
                    <h1 className="text-lg font-semibold leading-tight">{t('flow.page.title')}</h1>
                    {isPro && <p className="text-xs text-text-muted">{t('flow.page.tabsProcessed', { count: settings?.executionCount ?? 0 })}</p>}
                </div>
                {isPro && settings && <>
                    <span className="hidden text-[13px] font-medium sm:inline">{t(settings.enabled ? 'flow.page.enabled' : 'flow.page.disabled')}</span>
                    {master}<Separator orientation="vertical" className="mx-2 hidden h-5 sm:block" />
                </>}
                <ThemeToggle className="border-0 bg-transparent shadow-none" onThemeChange={theme => Storage.merge('settings', { theme })} />
                {isPro && <Button variant="ghost" size="icon" aria-label={t('flow.settings')} onClick={() => setDialog('settings')}><Settings2 /></Button>}
            </header>
            <div className="flow-work">
                {isLoading ? <p role="status">{t('common.loading')}</p> : !isPro ?
                    <Example pro={false} edit={edit} browse={browse} /> :
                    failed ? <div role="alert" className="mt-8 flex items-center gap-3">{t('flow.page.loadFailed')}
                        <Button variant="outline" onClick={refresh}>{t('flow.refresh')}</Button></div> :
                    !settings ? <p role="status">{t('common.loading')}</p> : <>
                        <div className="flow-tools">
                            <Button variant="ghost" onClick={browse}><LayoutTemplate />{t('flow.page.templates')}</Button>
                            <Button variant="ghost" title={t(historyPermissionGranted ? 'flow.page.aiSuggestTitle' : 'flow.page.aiSuggestGrantTitle')}
                                onClick={handleOpenProposalModal}><Sparkles className="text-primary" />{t('flow.proposalModal.heading')}</Button>
                            <span className="grow" />
                            {!showTest && !draft && <Button variant="ghost" onClick={() => toggleTest(true)}><FlaskConical />{t('flow.testPanel.title')}</Button>}
                            <Button variant="ghost" disabled={!settings.enabled || !rules.some(rule => rule.enabled)}
                                onClick={() => setDialog('saved')}><Play />{t(narrow ? 'flow.runShort' : 'flow.run')}</Button>
                            <Button onClick={() => edit(blankRule())}><Plus />{t('flow.editor.createHeading')}</Button>
                        </div>
                        <div className={!narrow && (draft || showTest) ? 'flow-split' : ''}>
                            {rules.length ? <RuleList rules={rules} library={library} edit={edit} remove={remove}
                                active={draft ? draft.id : showTest ? matches[0]?.id : undefined} /> :
                                <Example pro edit={edit} browse={browse} />}
                            {draft ? <RuleEditor rule={draft} library={library} tabs={tabs} narrow={narrow} save={save}
                                close={() => edit()} change={patch => { setDraft({ ...draft, ...patch }); setDirty(true); }} /> :
                                showTest && <TryPanel library={library} tabs={tabs} rules={rules} matches={matches}
                                    sample={sample} change={setSample} narrow={narrow} edit={edit} close={() => toggleTest(false)} />}
                        </div>
                        {dialog === 'ai' && <FlowProposalModal library={library} tabs={tabs} onClose={close} />}
                        {dialog === 'saved' && <SavedPreview close={close} />}
                        {dialog === 'templates' && <ModalTemplate open heading={t('flow.page.templates')} onOpenChange={open => !open && close()}>
                            <Templates rules={rules} remove={remove} />
                        </ModalTemplate>}
                        {dialog === 'settings' && <ModalTemplate open heading={t('flow.settings')} onOpenChange={open => !open && close()}>
                            <div className="flex justify-between text-sm">{t('flow.sort')}{master}</div>
                            <div className="flex justify-between text-sm">{t('flow.pin')}
                                <Switch aria-label={t('flow.pin')} checked={settings.showRuleTest !== false}
                                    onCheckedChange={value => report(store.showRuleTest(value))} />
                            </div>
                            <Button variant="outline" onClick={() => { void refresh(); close(); }}><RefreshCw />{t('flow.refresh')}</Button>
                            <details className="pb-4 text-sm"><summary className="cursor-pointer">{t('flow.page.howItWorks')}</summary>
                                {[0, 1, 2, 3].map(i => <p key={i} className="mt-2 text-text-muted">{t('flow.page.howItWorksItems.' + i)}</p>)}
                            </details>
                        </ModalTemplate>}
                    </>}
            </div>
            <Toaster richColors position={direction === 'rtl' ? 'bottom-left' : 'bottom-right'} />
        </SidebarInset>
    </SidebarProvider>;
}

async function mountFlowPage(): Promise<void> {
    await initI18n();
    reloadOnLanguageChange();
    listenForBrainDumpShortcut();
    setDocumentTitle('document.flowTitle');

    try {
        await textSizeService.initialize();
    } catch (error) {
        console.error('Failed to initialize text size service:', error);
    }

    const container = document.getElementById('root');
    if (!container) {
        return;
    }

    createRoot(container).render(
        <StrictMode>
            <LocaleDirectionProvider>
                <ManagerSidePanel><FlowPage /></ManagerSidePanel>
            </LocaleDirectionProvider>
        </StrictMode>
    );
}

void mountFlowPage();
