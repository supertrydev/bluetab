import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Folder, PanelTop, RotateCcw, StickyNote } from 'lucide-react';
import { resolveNewTabBackground, validateNewTabHome } from '@/config/new-tab';
import { localFaviconUrl } from '@/platform/local-favicon';
import { BRAIN_DUMP_PREFS_KEY } from '@/services/brain-dump-keys';
import { GROUP_ACTIVITY_KEY } from '@/utils/group-recency';
import { formatReminderWhen } from '@/utils/reminder-display';
import {
    applyNewTabDocumentMetadata, formatNewTabDate, formatNewTabTime, getNewTabLocaleTag,
    getNewTabStrings, resolveNewTabLanguage,
} from './localization';
import { PomodoroStatusDeferred } from './PomodoroStatusDeferred';
import { applyNewTabLook, watchHome, type HomeData } from './runtime';
import { useNewTabSimplifyMode } from './useNewTabSimplifyMode';
import { recentGroups, upcomingReminders } from './home-data';
import { NEW_TAB_GROUP } from './identity';

function SiteIcon({ url, favicon }: { url?: string; favicon?: string }) {
    const src = localFaviconUrl(url, favicon);
    const [failed, setFailed] = useState(false);
    if (!src || failed) return <PanelTop aria-hidden="true" />;
    return <img src={src} alt="" width={16} height={16} onError={() => setFailed(true)} />;
}

function useMinute() {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        const tick = () => {
            clearTimeout(timer);
            if (document.hidden) return;
            const current = Date.now();
            setNow(current);
            timer = setTimeout(tick, 60_000 - current % 60_000);
        };
        tick();
        document.addEventListener('visibilitychange', tick);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', tick);
        };
    }, []);
    return now;
}

export default function NewTab() {
    const [data, setData] = useState<HomeData>({});
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState(false);
    const [noteStatus, setNoteStatus] = useState<'noteSaved' | 'noteFailed'>();
    const [opening, setOpening] = useState(false);
    const [groupFailed, setGroupFailed] = useState(false);
    const now = useMinute();

    useNewTabSimplifyMode();
    useEffect(() => watchHome(next => {
        if (next.settings?.customNewTabEnabled !== true) {
            location.replace('about:blank');
            return;
        }
        setData(next);
    }), []);

    const { settings } = data;
    const language = resolveNewTabLanguage(settings?.language);
    const strings = getNewTabStrings(language);
    const sections = validateNewTabHome(settings?.newTabHome);
    const background = resolveNewTabBackground(sections.background);

    useEffect(() => {
        applyNewTabDocumentMetadata(language);
        const input = document.querySelector<HTMLInputElement>('#newtab-search.home #query');
        input?.setAttribute('placeholder', strings.searchPlaceholder);
        input?.setAttribute('aria-label', strings.searchPlaceholder);
    }, [language, strings.searchPlaceholder]);

    useEffect(() => {
        if (!settings) return;
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const apply = () => applyNewTabLook(settings.theme, background);
        apply();
        media.addEventListener('change', apply);
        return () => media.removeEventListener('change', apply);
    }, [settings, background]);

    useEffect(() => {
        if (noteStatus !== 'noteSaved') return;
        const timer = setTimeout(() => setNoteStatus(undefined), 2200);
        return () => clearTimeout(timer);
    }, [noteStatus]);

    async function saveNote(event: FormEvent) {
        event.preventDefault();
        const text = note.trim();
        if (!text || saving) return;
        setNoteStatus(undefined);
        setSaving(true);
        try {
            const response = await chrome.runtime.sendMessage({ action: 'brain-dump:save', text });
            if (!response?.success) throw new Error('Note save failed');
            setNote(current => current.trim() === text ? '' : current);
            setNoteStatus('noteSaved');
        } catch {
            setNoteStatus('noteFailed');
        } finally {
            setSaving(false);
        }
    }

    async function openGroup(groupId: string, restore: boolean) {
        if (opening) return;
        setOpening(true);
        setGroupFailed(false);
        try {
            const result = await chrome.runtime.sendMessage({ action: NEW_TAB_GROUP, groupId, restore });
            if (!result?.success) setGroupFailed(true);
        } catch {
            setGroupFailed(true);
        } finally {
            setOpening(false);
        }
    }

    const relative = new Intl.RelativeTimeFormat(getNewTabLocaleTag(language), { numeric: 'auto' });
    const countBack = (timestamp: number) => {
        const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
        if (minutes < 60) return relative.format(-minutes, 'minute');
        if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour');
        return relative.format(-Math.floor(minutes / 1440), 'day');
    };
    const time = (value: number | Date) => formatNewTabTime(value, language, undefined, settings?.timeFormat);
    const groups = sections.recentGroups === false ? [] : recentGroups(data.groups ?? [], data[GROUP_ACTIVITY_KEY]);
    const reminders = sections.reminders === false ? [] : upcomingReminders(data.reminders ?? [], now);
    return <>
        {data.pomodoroState?.isActive && createPortal(<PomodoroStatusDeferred />, document.getElementById('newtab-pomodoro')!)}
        {sections.clock !== false && createPortal(
            <time dateTime={new Date(now).toISOString()}><bdi>{time(now)}</bdi> <span>{formatNewTabDate(now, language)}</span></time>,
            document.getElementById('newtab-clock')!,
        )}
        {sections.quickNote !== false && data[BRAIN_DUMP_PREFS_KEY]?.enabled !== false && createPortal(
            <form className="quick-note" onSubmit={saveNote}>
                <StickyNote aria-hidden="true" />
                <input dir="auto" aria-label={strings.quickNote} placeholder={strings.quickNote}
                    value={note} onChange={event => { setNote(event.target.value); setNoteStatus(undefined); }} />
                <span role="status">{noteStatus && strings[noteStatus]}</span>
            </form>,
            document.getElementById('newtab-dump')!,
        )}
        {!!reminders.length && <ul className="reminders" aria-label={strings.reminders}>
            {reminders.map(reminder => <li key={reminder.id}>
                <a href={chrome.runtime.getURL('src/settings/index.html') + '#reminders'}>
                    {reminder.noteId ? <StickyNote aria-hidden="true" />
                        : reminder.targetType === 'group' ? <Folder aria-hidden="true" />
                            : <SiteIcon url={reminder.targetUrls?.[0]} />}
                    <span className="reminder-name"><bdi>{reminder.targetName}</bdi></span>
                    <span className="reminder-time">{formatReminderWhen(reminder.fireAt, new Date(now), time,
                        date => formatNewTabDate(date, language, { month: 'short', day: 'numeric' }),
                        value => strings.todayAt.replace('{{time}}', value),
                        value => strings.tomorrowAt.replace('{{time}}', value))}</span>
                </a>
            </li>)}
        </ul>}
        {!!groups.length && <section className="recent-groups" aria-label={strings.recentGroups}>
            {groupFailed && <p role="status">{strings.groupFailed}</p>}
            <ul>
                {groups.map(group => <li key={group.id}>
                    <button type="button" className="group-open" onClick={() => void openGroup(group.id, false)}
                        title={[group.name, group.tabCount !== undefined && strings.tabsCount(group.tabCount), countBack(group.recent)]
                            .filter(Boolean).join(' · ')}>
                        {!!group.sites?.length && <span className="group-icons">
                            {group.sites.map(tab => <SiteIcon key={tab.id} url={tab.url} favicon={tab.favicon} />)}
                        </span>}
                        <span className="group-name"><bdi>{group.name}</bdi></span>
                    </button>
                    {!!group.tabCount && <button type="button" className="group-restore" title={strings.openAll}
                        aria-label={strings.openAll + ' · ' + group.name}
                        onClick={() => void openGroup(group.id, true)}><RotateCcw aria-hidden="true" /></button>}
                </li>)}
            </ul>
        </section>}
    </>;
}
