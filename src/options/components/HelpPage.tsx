import { KeyCaps } from '@/components/KeyCaps';
import { COMMANDS } from '@/quick-search/commands';
import { actionShortcuts } from '@/quick-search/shortcuts';
import { QUICK_SEARCH_OPEN } from '@/quick-search/protocol';
import { openShortcutSettings } from '@/platform/extension-platform';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { ChevronDown, BookOpen, ExternalLink, HelpCircle, Keyboard, Mail } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { t as translate } from '@/i18n';
import { Storage } from '../../utils/storage';
import { SUPPORT_EMAIL } from '@/utils/support-contact';
import { getReleaseChangesVersion } from '@/utils/release-changes-route';

interface HelpPageProps {
  sidebarTrigger: ReactNode;
}

// FAQ data
const FAQ_ITEMS = [
  { id: 'freedMemory', questionKey: 'options.helpPage.faq.freedMemory.question', answerKey: 'options.helpPage.faq.freedMemory.answer' },
  {
    id: 'save-tabs',
    questionKey: 'options.helpPage.faq.saveTabs.question',
    answerKey: 'options.helpPage.faq.saveTabs.answer',
  },
  {
    id: 'storage',
    questionKey: 'options.helpPage.faq.storage.question',
    answerKey: 'options.helpPage.faq.storage.answer',
  },
  {
    id: 'projects',
    questionKey: 'options.helpPage.faq.projects.question',
    answerKey: 'options.helpPage.faq.projects.answer',
  },
  {
    id: 'cloud-sync',
    questionKey: 'options.helpPage.faq.cloudSync.question',
    answerKey: 'options.helpPage.faq.cloudSync.answer',
  },
  {
    id: 'focus-mode',
    questionKey: 'options.helpPage.faq.focusMode.question',
    answerKey: 'options.helpPage.faq.focusMode.answer',
  },
  {
    id: 'restore-group',
    questionKey: 'options.helpPage.faq.restoreGroup.question',
    answerKey: 'options.helpPage.faq.restoreGroup.answer',
  },
  {
    id: 'import-bookmarks',
    questionKey: 'options.helpPage.faq.importBookmarks.question',
    answerKey: 'options.helpPage.faq.importBookmarks.answer',
  },
  {
    id: 'shortcuts',
    questionKey: 'options.helpPage.faq.shortcuts.question',
    answerKey: 'options.helpPage.faq.shortcuts.answer',
  },
  {
    id: 'reminders',
    questionKey: 'options.helpPage.faq.reminders.question',
    answerKey: 'options.helpPage.faq.reminders.answer',
  },
  {
    id: 'data-privacy',
    questionKey: 'options.helpPage.faq.dataPrivacy.question',
    answerKey: 'options.helpPage.faq.dataPrivacy.answer',
  },
];

const SHORTCUTS = [
  ['_execute_action', 'options.helpPage.shortcutActions.openBluetab'],
  ['save-all-tabs', 'options.helpPage.shortcutActions.saveAllTabs'],
  ['save-current-tab', 'quickSearch.command.saveTab'],
  ['restore-last-group', 'quickSearch.command.restoreLast'],
  ['brain-dump', 'options.helpPage.shortcutActions.openBrainDump'],
  ['open-manager', 'options.helpPage.shortcutActions.openManager'],
  ['quick-search', 'quickSearch.title'],
];

function ShortcutList() {
  const [assigned, setAssigned] = useState<Record<string, string>>({});
  useEffect(() => {
    const refresh = () => {
      void chrome.commands.getAll().then(commands => setAssigned(Object.fromEntries(
        commands.map(command => [command.name, command.shortcut || '']),
      ))).catch(() => setAssigned({}));
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  const help = (key: string) => translate('quickSearch.help.' + key);
  const examples = [
    [help('word'), help('find')],
    [translate('quickSearch.command.closeDuplicates'), help('command')],
    ['+ ' + help('note'), help('write')],
    ['/', help('filter')],
    ['200 + 18%', '236'],
    ['yt ' + help('cats'), help('youtube')],
    [help('alias'), help('jump')],
  ];
  const keys = [
    ['↑+↓', help('move')], ['←+→', help('columns')], ['Enter', help('enter')],
    ['Ctrl+K', help('actions')], [actionShortcuts.restoreGroup, help('alternate')],
    [actionShortcuts.copyAddress, translate('quickSearch.action.copyAddress')],
    [actionShortcuts.addFavorite, help('favorite')], ['Shift+Enter', help('line')],
    ['Backspace', help('remove')], ['Esc', help('back')], ['Tab', help('tab')],
    ...(assigned['quick-search'] ? [[assigned['quick-search'], translate('common.close')]] : []),
  ];
  return <>
    <dl className="divide-y divide-border">
      {SHORTCUTS.map(([name, key]) => <div key={name} className="flex items-center justify-between gap-3 py-2 text-sm">
        <dt>{translate(key)}</dt>
        <dd>{assigned[name] ? <KeyCaps shortcut={assigned[name]} /> :
          <button type="button" className="text-primary hover:underline" onClick={openShortcutSettings}>
            {translate('options.helpPage.shortcutActions.assign')}
          </button>}</dd>
      </div>)}
    </dl>
    <section className="mt-7 border-t border-border pt-5 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold me-auto">{translate('quickSearch.title')}</h2>
        <button type="button" className="rounded-full bg-primary text-primary-foreground px-4 py-2"
          onClick={() => { void chrome.runtime.sendMessage({ action: QUICK_SEARCH_OPEN }).catch(() => {}); }}>
          {help('try')}
        </button>
        <a className="text-primary hover:underline" href={chrome.runtime.getURL('src/settings/index.html#quick-search')}>
          {translate('quickSearch.preferences.title')}
        </a>
      </div>
      {[examples, keys].map((items, index) => <div key={index} className="mt-5">
        <h3 className="font-semibold mb-2">{help(index ? 'keys' : 'type')}</h3>
        <dl className="divide-y divide-border">
          {items.map(([value, meaning]) => <div className="grid grid-cols-[35%_1fr] items-center gap-3 py-1.5" key={value}>
            <dt>{index ? <KeyCaps shortcut={value} /> : <bdi dir="ltr" className="text-primary font-medium">{value}</bdi>}</dt>
            <dd>{meaning}</dd>
          </div>)}
        </dl>
        {!index && <>
          <p className="mt-2 text-text-muted">{help('sources')}</p>
          <details className="mt-3">
            <summary className="cursor-pointer font-medium text-primary">
              {translate('quickSearch.filter.commands')} ({COMMANDS.length})
            </summary>
            <ul className="mt-2 grid grid-cols-1 manager-sm:grid-cols-2 gap-x-6 gap-y-1.5">
              {COMMANDS.map(id => <li key={id}>{translate('quickSearch.command.' + id)}</li>)}
            </ul>
          </details>
        </>}
      </div>)}
    </section>
  </>;
}

const CHANGELOG = [
  {
    version: '2.4.0',
    changeKeys: [
      'options.helpPage.changelog.v2_4_0_1',
      'options.helpPage.changelog.v2_4_0_2',
      'options.helpPage.changelog.v2_4_0_3',
      'options.helpPage.changelog.v2_4_0_4',
    ],
  },
  {
    version: '2.3.0',
    changeKeys: [
      'options.helpPage.changelog.v2_3_0_1',
      'options.helpPage.changelog.v2_3_0_2',
      'options.helpPage.changelog.v2_3_0_3',
      'options.helpPage.changelog.v2_3_0_4',
    ],
  },
  {
    version: '2.2.0',
    changeKeys: [
      'options.helpPage.changelog.v2_2_0_1',
      'options.helpPage.changelog.v2_2_0_2',
      'options.helpPage.changelog.v2_2_0_3',
      'options.helpPage.changelog.v2_2_0_4',
    ],
  },
  {
    version: '2.1.0',
    changeKeys: ['options.helpPage.changelog.v2_1_0_1'],
  },
  {
    version: '2.0.0',
    changeKeys: [
      'options.helpPage.changelog.v2_0_0_1',
      'options.helpPage.changelog.v2_0_0_2',
      'options.helpPage.changelog.v2_0_0_3',
      'options.helpPage.changelog.v2_0_0_4',
    ],
  },
  {
    version: '1.0.7',
    date: '2026-11',
    changeKeys: [
      'options.helpPage.changelog.v1_0_7_1',
      'options.helpPage.changelog.v1_0_7_2',
      'options.helpPage.changelog.v1_0_7_3',
      'options.helpPage.changelog.v1_0_7_4',
    ],
  },
];

function FAQItem({ id, question, answer, isOpen, onToggle }: {
  id: string;
  question: string;
  answer: string;
  isOpen: boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <div className="border-b border-border last:border-b-0">
      <button
        className="w-full flex items-center justify-between py-4 text-start hover:text-primary transition-colors"
        onClick={() => onToggle(id)}
        aria-expanded={isOpen}
      >
        <span className="text-sm font-medium pe-4">{question}</span>
        <ChevronDown
          className={`w-4 h-4 flex-shrink-0 text-muted-foreground transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>
      {isOpen && (
        <div className="pb-4 text-sm text-muted-foreground">
          {answer}
        </div>
      )}
    </div>
  );
}

export function HelpPage({ sidebarTrigger }: HelpPageProps) {
  const { t } = useTranslation();
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [releaseVersion] = useState(() => getReleaseChangesVersion(window.location.hash));
  const releaseHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    releaseHeading.current?.focus();
  }, []);

  const faqItems = FAQ_ITEMS.map((item) => ({
    id: item.id,
    question: translate(item.questionKey),
    answer: translate(item.answerKey),
  }));

  const tabLabels = {
    faq: t('options.helpPage.tabs.faq'),
    shortcuts: t('options.helpPage.tabs.shortcuts'),
    changelog: t('options.helpPage.tabs.changelog'),
    feedback: t('options.helpPage.tabs.feedback'),
  } as const;

  const handleFaqToggle = (id: string) => {
    setOpenFaqId(prev => (prev === id ? null : id));
  };

  const handleRetakeOnboarding = async () => {
    await Storage.set('onboarding_state', { completed: false });
    await chrome.tabs.create({
      url: chrome.runtime.getURL('src/onboarding/index.html'),
    });
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-50 flex h-16 shrink-0 items-center gap-2 border-b border-border-glass px-4 bg-glass-bg backdrop-blur-md">
        {sidebarTrigger}
        <div className="flex items-center gap-2">
          <HelpCircle className="h-5 w-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold text-text-strong">{t('options.helpPage.title')}</h1>
            <p className="text-xs text-text-muted">{t('options.helpPage.subtitle')}</p>
          </div>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-4">
        <div className="max-w-3xl mx-auto w-full">
          {/* Onboarding re-trigger */}
          <div className="flex items-center justify-between mb-6 py-4 px-5 rounded-md bg-primary-muted">
            <div>
              <p className="text-sm font-medium">{t('options.helpPage.firstTimeTitle')}</p>
              <p className="text-xs text-muted-foreground">{t('options.helpPage.firstTimeDescription')}</p>
            </div>
            <button
              onClick={handleRetakeOnboarding}
              className="text-sm text-primary hover:underline flex items-center gap-1 ms-4 flex-shrink-0"
            >
              <BookOpen className="w-4 h-4" />
              {t('options.helpPage.takeTourAgain')}
            </button>
          </div>

          {/* Tabs */}
          <Tabs.Root defaultValue={releaseVersion ? 'changelog' : 'faq'}>
            <Tabs.List className="mb-2 inline-flex h-10 max-w-full items-stretch gap-0.5 overflow-x-auto rounded-full border border-border-glass bg-accent p-1">
              {(['faq', 'shortcuts', 'changelog', 'feedback'] as const).map((tab) => (
                <Tabs.Trigger
                  key={tab}
                  value={tab}
                  className="whitespace-nowrap rounded-full px-4 text-sm font-medium capitalize text-muted-foreground transition-all duration-300 hover:text-foreground data-[state=active]:bg-segment data-[state=active]:text-foreground data-[state=active]:shadow-md"
                >
                  {tabLabels[tab]}
                </Tabs.Trigger>
              ))}
            </Tabs.List>

            {/* FAQ Tab */}
            <Tabs.Content value="faq" className="py-4">
              <div className="rounded-lg border border-border bg-card px-5">
                {faqItems.map((item) => (
                  <FAQItem
                    key={item.id}
                    id={item.id}
                    question={item.question}
                    answer={item.answer}
                    isOpen={openFaqId === item.id}
                    onToggle={handleFaqToggle}
                  />
                ))}
              </div>
            </Tabs.Content>

            {/* Shortcuts Tab */}
            <Tabs.Content value="shortcuts" className="py-4">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                  {t('options.helpPage.shortcutIntro')}
                </p>
                {/* chrome:// pages cannot be opened from an <a href>; see openShortcutSettings. */}
                <button
                  type="button"
                  onClick={openShortcutSettings}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                >
                  <Keyboard className="h-4 w-4" />
                  {t('options.helpPage.editShortcuts')}
                  <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              </div>
              <ShortcutList />
            </Tabs.Content>

            {/* Changelog Tab */}
            <Tabs.Content value="changelog" className="py-4">
              <div className="space-y-8">
                {CHANGELOG.map((entry) => (
                  <div key={entry.version} className="flex gap-4">
                    <div className="flex flex-col items-center">
                      <div className="w-3 h-3 rounded-full bg-primary mt-1 flex-shrink-0" />
                      <div className="w-px flex-1 bg-border mt-2" />
                    </div>
                    <div className="pb-4 flex-1">
                      <div className="flex items-baseline gap-3 mb-3">
                        <h3
                          dir="ltr"
                          ref={entry.version === releaseVersion ? releaseHeading : undefined}
                          tabIndex={entry.version === releaseVersion ? -1 : undefined}
                          className="scroll-mt-20 rounded-sm text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          v{entry.version}
                        </h3>
                        {entry.date && <span dir="ltr" className="text-xs text-muted-foreground">{entry.date}</span>}
                      </div>
                      <ul className="space-y-1.5">
                        {entry.changeKeys.map((changeKey) => (
                          <li key={changeKey} className="flex items-start gap-2 text-sm text-muted-foreground">
                            <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-muted-foreground/60 flex-shrink-0" />
                            {translate(changeKey)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ))}
              </div>
              <a
                href="https://github.com/supertrydev/bluetab/releases"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
              >
                {t('options.helpPage.changelog.previousVersions')}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </Tabs.Content>

            {/* Feedback Tab */}
            <Tabs.Content value="feedback" className="py-4">
              <div className="space-y-6 max-w-lg">
                <div>
                  <h3 className="text-base font-semibold mb-2">{t('options.helpPage.feedback.supportTitle')}</h3>
                  <p className="text-sm text-muted-foreground mb-4">
                    {t('options.helpPage.feedback.supportDescription')}
                  </p>
                  <a
                    href={`mailto:${SUPPORT_EMAIL}`}
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover hover:text-primary-foreground transition-colors text-sm font-medium"
                  >
                    <Mail className="w-4 h-4" />
                    <bdi dir="ltr">{SUPPORT_EMAIL}</bdi>
                  </a>
                </div>

                <div>
                  <h3 className="text-base font-semibold mb-2">{t('options.helpPage.feedback.bugTitle')}</h3>
                  <p className="text-sm text-muted-foreground mb-4">
                    {t('options.helpPage.feedback.bugDescription')}
                  </p>
                  <a
                    href="https://github.com/supertrydev/bluetab/issues/new?template=bug.yml"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover hover:text-primary-foreground transition-colors text-sm font-medium"
                  >
                    <ExternalLink className="w-4 h-4" />
                    {t('options.helpPage.feedback.bugButton')}
                  </a>
                </div>

                <div>
                  <h3 className="text-base font-semibold mb-2">{t('options.helpPage.feedback.featureTitle')}</h3>
                  <p className="text-sm text-muted-foreground mb-4">
                    {t('options.helpPage.feedback.featureDescription')}
                  </p>
                  <a
                    href="https://github.com/supertrydev/bluetab/issues/new?template=feature.yml"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-card hover:bg-muted transition-colors text-sm"
                  >
                    <ExternalLink className="w-4 h-4" />
                    {t('options.helpPage.feedback.featureButton')}
                  </a>
                </div>
              </div>
            </Tabs.Content>
          </Tabs.Root>
        </div>
      </div>
    </div>
  );
}
