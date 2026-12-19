import { IS_FIREFOX } from '@/platform/browser-target';
import { QUICK_SEARCH_OPEN } from '@/quick-search/protocol';
import { openShortcutSettings } from '@/platform/extension-platform';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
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

// Keyboard shortcuts data
const SHORTCUTS = [
  { keys: IS_FIREFOX ? ['Alt', 'T'] : [], actionKey: 'options.helpPage.shortcutActions.openBluetab' },
  { keys: ['Alt', 'S'], actionKey: 'options.helpPage.shortcutActions.saveAllTabs' },
  { keys: ['Alt', 'Q'], actionKey: 'options.helpPage.shortcutActions.openBrainDump' },
  { keys: ['Alt', 'B'], actionKey: 'options.helpPage.shortcutActions.openManager' },
  { keys: ['Alt', 'K'], actionKey: 'quickSearch.title', open: true },
];

const CHANGELOG = [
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
              <div className="grid grid-cols-1 manager-sm:grid-cols-2 gap-3">
                {SHORTCUTS.map(({ keys, actionKey, open }) => (
                  <div
                    key={actionKey}
                    className="flex items-center justify-between gap-3 rounded-md bg-muted px-4 py-3"
                  >
                    {open ? (
                      <button type="button" className="text-sm text-primary hover:underline"
                        onClick={() => { void chrome.runtime.sendMessage({ action: QUICK_SEARCH_OPEN }).catch(() => {}); }}>
                        {translate(actionKey)}
                      </button>
                    ) : <span className="text-sm">{translate(actionKey)}</span>}
                    <div className="flex items-center gap-1">
                      {!keys.length && <button type="button" className="text-xs text-primary hover:underline" onClick={openShortcutSettings}>
                        {t('options.helpPage.shortcutActions.assign')}
                      </button>}
                      {keys.map((k, i) => (
                        <Fragment key={k}>
                          {i > 0 && <span className="text-muted-foreground text-xs">+</span>}
                          <kbd dir="ltr" className="inline-flex h-6 min-w-6 items-center justify-center rounded-xs bg-bg-1 border border-border px-1.5 text-xs font-mono text-text-muted">
                            {k}
                          </kbd>
                        </Fragment>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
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
