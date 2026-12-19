import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bookmark, ExternalLink, History, Link2, Pencil, Plus, RotateCcw, Search, Star, Trash2, X } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { KeyCaps } from '@/components/KeyCaps';
import { toast } from '@/components/Toast';
import { t } from '@/i18n';
import {
  getQuickSearchSettings, getQuickSearchShortcut, hasQuickSearchPermission, openShortcutSettings, removeQuickLink,
  resetQuickSearchOrder, saveQuickLink, setQuickLinkEnabled, setQuickSearchSource, updateQuickReference, visibleQuickReferences,
} from '@/quick-search/settings';
import { QUICK_SEARCH_SETTINGS_KEY, quickLinkErrors, readReference, type QuickSearchSettings as Preferences } from '@/quick-search/preferences';
import type { QuickLink } from '@/quick-search/quick-links';

const text = (key: string) => t('quickSearch.preferences.' + key);
const failed = () => toast.error(t('quickSearch.failed'));
const row = 'flex items-center gap-3 min-h-[38px]';
const control = 'inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-muted text-primary font-medium';
const small = 'rounded-md p-1.5 text-text-muted hover:bg-muted hover:text-text-strong';
const section = 'border-t border-border mt-3 pt-3';

function LinkEditor({ initial, settings, close }: { initial: QuickLink; settings: Preferences; close: () => void }) {
  const [link, setLink] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const draft = { ...link, name: link.name.trim(), keyword: link.keyword.trim(), template: link.template.trim() };
  const errors = quickLinkErrors(draft, settings);

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent aria-describedby={undefined}>
      <DialogTitle className="mb-1">{text(link.id ? 'edit' : 'add')}</DialogTitle>
      <form className="space-y-4 text-sm" onSubmit={event => {
        event.preventDefault();
        setSubmitted(true);
        if (busy || Object.values(errors).some(Boolean)) return;
        setBusy(true);
        void saveQuickLink({ ...draft, id: draft.id || undefined }).then(close).catch(() => {
          setBusy(false);
          setError(true);
        });
      }}>
        {(['name', 'keyword', 'template'] as const).map(key => {
          const invalid = submitted && !!errors[key];
          return <div key={key}>
            <label className="block font-medium" htmlFor={'quick-' + key}>{text(key)}</label>
            <input id={'quick-' + key} value={link[key]} dir={key === 'template' ? 'ltr' : 'auto'}
              className="mt-1.5 w-full rounded-md border border-field bg-bg-1 px-3 py-2"
              maxLength={key === 'name' ? 100 : key === 'keyword' ? 40 : 2000}
              aria-invalid={invalid} aria-describedby={invalid ? key + '-error' : undefined}
              onChange={event => setLink({ ...link, [key]: event.target.value })} />
            {invalid && <p id={key + '-error'} role="alert" className="mt-1 text-danger">{text(errors[key])}</p>}
          </div>;
        })}
        {error && <p role="alert">{t('quickSearch.failed')}</p>}
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className={control} onClick={close}>{t('common.cancel')}</button>
          <button type="submit" disabled={busy} className="bg-primary text-primary-foreground rounded-full px-4 py-2">{t('common.save')}</button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

export function QuickSearchSettings() {
  const { i18n } = useTranslation();
  const [settings, setSettings] = useState<Preferences>();
  const [editor, setEditor] = useState<QuickLink>();
  const [shortcut, setShortcut] = useState('');
  useEffect(() => {
    let revision = 0;
    const load = async () => {
      const current = ++revision;
      const [prefs, assigned, bookmarks, history] = await Promise.all([
        getQuickSearchSettings(), getQuickSearchShortcut(), hasQuickSearchPermission('bookmarks'), hasQuickSearchPermission('history'),
      ]);
      const references = await visibleQuickReferences(prefs.references);
      if (revision !== current) return;
      setSettings({ ...prefs, references, bookmarks: prefs.bookmarks && bookmarks, history: prefs.history && history });
      setShortcut(assigned.shortcut);
    };
    const refresh = () => { void load().catch(failed); };
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && [QUICK_SEARCH_SETTINGS_KEY, 'groups', 'archivedGroups'].some(key => key in changes)) refresh();
    };
    refresh();
    chrome.storage.onChanged.addListener(changed);
    // @types/chrome declares only addListener on these two events.
    const events = [chrome.permissions.onRemoved, chrome.permissions.onAdded] as chrome.events.Event<() => void>[];
    for (const event of events) event.addListener(refresh);
    window.addEventListener('focus', refresh);
    return () => {
      revision++;
      chrome.storage.onChanged.removeListener(changed);
      for (const event of events) event.removeListener(refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [i18n.language]);

  function remove(link: QuickLink) {
    void removeQuickLink(link.id).then(() => toast.message(text('deleted'), {
      duration: 7000, action: { label: t('quickSearch.action.undo'), onClick: () => { void saveQuickLink(link).catch(failed); } },
    })).catch(failed);
  }

  return <section className="text-sm text-text-strong">
    <h3 className="flex items-center gap-2 mb-3 text-base font-semibold"><Search size={20} />{t('quickSearch.title')}</h3>
    <div className={row + ' flex-wrap'}>
      {text('shortcut')}
      {shortcut ? <KeyCaps shortcut={shortcut} /> : <button className={control} onClick={openShortcutSettings}>{t('options.helpPage.shortcutActions.assign')}</button>}
      <button className={control + ' ms-auto'} onClick={openShortcutSettings}>{text('browser')}<ExternalLink size={15} /></button>
    </div>
    {settings && <>
      <div className={section}>
        <div className={row}>
          <h4 className="font-semibold">{text('links')}</h4>
          <button className={control + ' ms-auto'} aria-label={text('add')}
            onClick={() => setEditor({ name: '', keyword: '', template: '', enabled: true, id: '' })}>
            <Plus size={16} />{t('common.add')}
          </button>
        </div>
        {settings.links.map(link => <div key={link.id} className={row}>
          <Link2 size={16} className="shrink-0 text-text-muted" />
          <bdi className="w-32 truncate" title={link.name}>{link.name}</bdi>
          <bdi className="w-20 truncate font-medium text-primary">{link.keyword}</bdi>
          <bdi dir="ltr" className="hidden manager-md:block min-w-0 flex-1 truncate text-xs text-text-muted" title={link.template}>
            {link.template.replace(/^https?:\/\/(www\.)?/, '')}
          </bdi>
          <Switch className="ms-auto" aria-label={link.name} checked={link.enabled}
            onCheckedChange={checked => { void setQuickLinkEnabled(link.id, checked).catch(failed); }} />
          <div className="flex gap-1">
            <button className={small} aria-label={t('common.edit') + ' ' + link.name} onClick={() => setEditor(link)}><Pencil size={16} /></button>
            <button className={small} aria-label={t('common.delete') + ' ' + link.name} onClick={() => remove(link)}><Trash2 size={16} /></button>
          </div>
        </div>)}
      </div>
      <div className={section}>
        <h4 className="mb-1 font-semibold">{text('references')}</h4>
        {!settings.references.length && <p className="text-text-muted">{text('none')}</p>}
        {settings.references.map(ref => {
          const parts = readReference(ref.key);
          const title = parts?.[0] === 'command' ? t('quickSearch.command.' + parts[1]) : ref.title;
          return <div key={ref.key} className={row}>
            <bdi className="truncate flex-1">{title}</bdi>
            {ref.shortName && <button className={control} aria-label={text('removeName') + ' ' + ref.shortName}
              onClick={() => { void updateQuickReference(ref.key, ref.title, { shortName: '' }).catch(failed); }}>
              <bdi>{ref.shortName}</bdi><X size={15} />
            </button>}
            {ref.favorite && <button className={small + ' flex items-center gap-2'} aria-label={t('quickSearch.action.removeFavorite') + ' ' + title}
              onClick={() => { void updateQuickReference(ref.key, ref.title, { favorite: false }).catch(failed); }}>
              <Star size={16} /><span className="hidden manager-sm:inline">{t('quickSearch.action.removeFavorite')}</span>
            </button>}
          </div>;
        })}
      </div>
      <div className={section}>
        <h4 className="mb-1 font-semibold">{text('sources')}</h4>
        {(['bookmarks', 'history'] as const).map(source => <label className={row} key={source}>
          {source === 'bookmarks' ? <Bookmark size={17} /> : <History size={17} />}
          {t('quickSearch.filter.' + source)}
          <Switch className="ms-auto" checked={settings[source]} aria-label={t('quickSearch.filter.' + source)}
            onCheckedChange={checked => { void setQuickSearchSource(source, checked).catch(failed); }} />
        </label>)}
      </div>
      <div className={section + ' ' + row}>
        <div><h4 className="font-semibold">{text('order')}</h4><p className="text-xs text-text-muted">{text('local')}</p></div>
        <button className={control + ' ms-auto rounded-full border border-border px-3'} onClick={() => {
          void resetQuickSearchOrder().then(() => toast.success(text('reset'))).catch(failed);
        }}><RotateCcw size={15} />{t('common.reset')}</button>
      </div>
      {editor && <LinkEditor initial={editor} settings={settings} close={() => setEditor(undefined)} />}
    </>}
  </section>;
}
