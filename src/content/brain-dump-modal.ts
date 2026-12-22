/**
 * @module content/brain-dump-modal
 *
 * WHY:  Phase 9 ADHD-21..22 — users press a keyboard shortcut and expect an
 *       immediate capture surface on whatever page they're on, without
 *       context-switching to the sidepanel or a popup. A content-script
 *       modal injected at shortcut-fire time IS that capture surface.
 *       Because the script runs inside the host page's document and the
 *       host's CSS cannot be trusted, element styles are inline and
 *       important. Only the placeholder pseudo-element needs a scoped rule.
 *
 * WHAT: An IIFE that:
 *       1. Idempotency-guards on window.__bluetabBrainDumpModalOpen so
 *          repeated shortcut presses don't stack modals.
 *       2. Queries the service worker for BrainDumpPrefs to seed the
 *          attach/detach chip state (remembered-last-choice — ADHD-22).
 *       3. Renders a centered modal with backdrop, autofocused textarea,
 *          detachable tab-context chip (active tab title + URL + favicon),
 *          and footer hint "Enter to save · Esc to cancel".
 *       4. Enter (without shift) → posts {action:'brain-dump:save', text,
 *          tabContext?} to the SW and closes on success. Also posts
 *          {action:'brain-dump:set-prefs', tabContextDefault} to record
 *          the attach choice.
 *       5. Shift+Enter inserts a newline (native textarea behavior).
 *       6. Esc → close without saving.
 *       7. Backdrop click → close without saving.
 *
 * HOW:  - All DOM is built via document.createElement; no template strings
 *         with innerHTML to avoid any CSP concerns on strict host pages.
 *       - Event listeners use capture phase for Escape so host-page
 *         listeners can't swallow the key.
 *       - Tab-context captured from document.title / location.href /
 *         <link rel~=icon> at modal-mount time — the SW already validated
 *         this tab is not a restricted URL before injection. Bluetab's own
 *         pages load this script themselves and attach nothing.
 *
 * NOT:  Does not read/write chrome.storage directly — all persistence flows
 *         through the SW via chrome.runtime.sendMessage. Keeps the content
 *         script stateless across injections.
 *       Does not use crypto.randomUUID for the entry id — the SW handles
 *         id generation in BrainDumpService.add so ids are consistent.
 *       Does not touch any Tailwind class or the host page's stylesheet.
 */

import { DEFAULT_REMINDER_PRESET, REMINDER_PRESETS, isFutureReminderTime, isReminderPreset, type NoteReminderTiming } from '@/utils/reminder-presets';
import { toLocalDateTimeInputValue } from '@/utils/local-date';
import { BRAIN_DUMP_STRINGS, type BrainDumpStrings } from '@/i18n/brain-dump-strings';

declare const __BLUETAB_BROWSER__: string | undefined;

(async () => {
  const MOUNT_FLAG = '__bluetabBrainDumpModalOpen';
  const win = window as typeof window & { [MOUNT_FLAG]?: boolean };

  if (win[MOUNT_FLAG]) {
    // Already mounted — a second shortcut press is a no-op. The open modal
    // stays focused so the user's keystroke isn't lost.
    return;
  }
  win[MOUNT_FLAG] = true;

  // Keep the content script small and independent of i18next. Only the worker
  // loads the selected language; the English subset also covers a lost reply.
  const presentation = await chrome.runtime.sendMessage({ action: 'brain-dump:get-presentation' })
    .catch(() => null) as { language?: string; direction?: 'ltr' | 'rtl'; strings?: BrainDumpStrings } | null;
  const strings = { ...BRAIN_DUMP_STRINGS, ...presentation?.strings };
  const translate = (key: keyof BrainDumpStrings): string => strings[key];

  // --- Capture tab context ------------------------------------------------

  function findFaviconHref(): string | undefined {
    const link = document.querySelector<HTMLLinkElement>(
      'link[rel~="icon"], link[rel="shortcut icon"]',
    );
    return link?.href || undefined;
  }

  // On a Bluetab page there is no site to attach or summarize.
  const onOwnPage = /^(chrome|moz)-extension:$/.test(location.protocol);

  const tabContext = {
    url: location.href,
    title: document.title || location.href,
    favicon: findFaviconHref(),
  };

  // Runtime state — mutated by UI interactions, read at save time.
  let attached = !onOwnPage; // Seeded below via getPrefs handshake.
  let canSummarizePageToDump = false;
  let savePending = false;
  let finished = false;
  // Plan 14-07 (INTEG-11) — destination override. Default null = save to
  // Bluetab inbox only. When non-null, the SW also routes the entry to
  // the chosen integration via integrationService.dispatchVerb.
  let destinationOverride: { integrationId: string; accountId: string; target?: string | null } | null = null;
  let unavailableDestinationMessage: string | null = null;
  // Calendar-specific: user-chosen start time and duration.
  function tomorrowSameTime(): string {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  let calendarStartIso = tomorrowSameTime();
  let calendarDurationMinutes = 30;

  // --- DOM ----------------------------------------------------------------

  // Bluetab pages follow the theme chosen in Bluetab, sites follow the system.
  const isDark = onOwnPage
    ? document.documentElement.classList.contains('dark')
    : window.matchMedia?.('(prefers-color-scheme: dark)').matches;

  // Matches --ring in styles/tokens/colors.css.
  const ringColor = isDark ? 'hsl(226 82% 74%)' : 'hsl(226 68% 46%)';

  function style(element: HTMLElement, properties: Record<string, string>): void {
    for (const [name, value] of Object.entries(properties)) {
      element.style.setProperty(name, value, 'important');
    }
  }

  function createElement<K extends keyof HTMLElementTagNameMap>(tag: K, root = false): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    const control = tag === 'button' || tag === 'select' || tag === 'input';
    style(element, {
      all: root ? 'initial' : 'unset',
      direction: 'inherit',
      'unicode-bidi': 'normal',
      display: tag === 'div' || tag === 'option' ? 'block' : control || tag === 'textarea' || tag === 'img' ? 'inline-block' : 'inline',
      ...(control ? { cursor: 'pointer', outline: 'none' } : {}),
      ...((tag === 'select' || tag === 'input') ? { appearance: 'auto', 'color-scheme': isDark ? 'dark' : 'light' } : {}),
    });
    if (control) {
      element.addEventListener('focus', () => {
        if (element.matches(':focus-visible')) style(element, { outline: `2px solid ${ringColor}`, 'outline-offset': '2px' });
      });
      element.addEventListener('blur', () => style(element, { outline: 'none' }));
    }
    return element;
  }

  const backdrop = createElement('div', true);
  backdrop.setAttribute('data-bluetab-brain-dump', 'backdrop');
  backdrop.lang = presentation?.language ?? 'en';
  backdrop.dir = presentation?.direction === 'rtl' ? 'rtl' : 'ltr';
  style(backdrop, {
    direction: backdrop.dir,
    position: 'fixed',
    top: '0',
    left: '0',
    right: '0',
    bottom: '0',
    width: '100vw',
    height: '100vh',
    background: 'rgba(0, 0, 0, 0.60)',
    'backdrop-filter': 'blur(4px)',
    '-webkit-backdrop-filter': 'blur(4px)',
    'z-index': '2147483646',
    display: 'flex',
    'align-items': 'center',
    'justify-content': 'center',
    'font-family':
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  });

  const card = createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', translate('brainDumpModal.title'));
  style(card, {
    width: 'min(520px, calc(100vw - 40px))',
    'max-height': 'calc(90vh)',
    'overflow-y': 'auto',
    padding: '24px',
    background: isDark ? 'hsla(220, 14%, 10%, 0.7)' : 'hsla(220, 15%, 97%, 0.96)',
    color: isDark ? 'hsl(220, 10%, 85%)' : 'hsl(220, 15%, 10%)',
    'border-radius': '12px',
    'box-shadow': '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
    display: 'flex',
    'flex-direction': 'column',
    gap: '12px',
    border: isDark ? '1px solid hsla(220, 15%, 50%, 0.12)' : '1px solid hsla(220, 15%, 20%, 0.15)',
    'backdrop-filter': 'blur(12px)',
    '-webkit-backdrop-filter': 'blur(12px)',
    'z-index': '2147483647',
  });

  // Header
  const header = createElement('div');
  style(header, {
    display: 'flex',
    'align-items': 'center',
    'justify-content': 'space-between',
    gap: '8px',
  });

  const title = createElement('div');
  title.textContent = translate('brainDumpModal.title');
  style(title, {
    'font-size': '15px',
    'font-weight': '600',
    'letter-spacing': '-0.01em',
  });

  const closeBtn = createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', translate('brainDumpModal.close'));
  closeBtn.textContent = '\u00D7'; // multiplication sign
  style(closeBtn, {
    appearance: 'none',
    background: 'transparent',
    border: 'none',
    color: 'inherit',
    'font-size': '20px',
    'line-height': '1',
    cursor: 'pointer',
    padding: '4px 8px',
    'border-radius': '8px',
    opacity: '0.7',
  });

  header.appendChild(title);
  header.appendChild(closeBtn);

  const borderColor = isDark ? 'hsla(220, 12%, 20%, 1)' : 'hsla(220, 12%, 88%, 1)';
  const inputBg = isDark ? 'hsla(220, 14%, 10%, 0.6)' : 'hsla(220, 15%, 99%, 0.6)';
  const mutedText = isDark ? 'hsl(220, 10%, 48%)' : 'hsl(220, 8%, 50%)';

  // Textarea
  const textarea = createElement('textarea');
  textarea.dir = 'auto';
  textarea.placeholder = translate('brainDumpModal.textareaPlaceholder');
  textarea.setAttribute('aria-label', translate('brainDumpModal.textareaAria'));
  style(textarea, {
    width: '100%',
    'min-height': '120px',
    'white-space': 'pre-wrap',
    'unicode-bidi': 'plaintext',
    'overflow-wrap': 'break-word',
    overflow: 'auto',
    cursor: 'text',
    'user-select': 'text',
    'max-height': '50vh',
    padding: '12px',
    'border-radius': '8px',
    border: `1px solid ${borderColor}`,
    background: inputBg,
    color: 'inherit',
    'font-size': '14px',
    'line-height': '1.5',
    outline: 'none',
    resize: 'vertical',
    'font-family': 'inherit',
    'box-sizing': 'border-box',
  });

  textarea.addEventListener('focus', () => style(textarea, { 'border-color': ringColor }));
  textarea.addEventListener('blur', () => style(textarea, { 'border-color': borderColor }));

  const placeholderStyle = createElement('style');
  style(placeholderStyle, { display: 'none' });
  placeholderStyle.textContent = `[data-bluetab-brain-dump="backdrop"] textarea::placeholder {
    color: ${mutedText} !important;
    opacity: 1 !important;
  }`;

  const summarizeBtn = createElement('button');
  summarizeBtn.type = 'button';
  summarizeBtn.textContent = translate('brainDumpModal.summarize');
  style(summarizeBtn, {
    appearance: 'none',
    border: `1px solid ${borderColor}`,
    'border-radius': '9999px',
    background: inputBg,
    color: 'inherit',
    cursor: 'pointer',
    padding: '8px 12px',
    'font-size': '12px',
    'font-weight': '500',
    display: 'none',
    'align-self': 'flex-end',
  });

  // Tab-context chip
  const chip = createElement('div');
  chip.setAttribute('data-bluetab-brain-dump', 'chip');
  style(chip, {
    display: 'flex',
    'align-items': 'center',
    gap: '8px',
    padding: '6px 10px',
    'border-radius': '9999px',
    border: `1px solid ${borderColor}`,
    'font-size': '12px',
    color: 'inherit',
    'max-width': '100%',
  });

  const chipIcon = createElement('img');
  if (tabContext.favicon) chipIcon.src = tabContext.favicon;
  chipIcon.alt = '';
  style(chipIcon, {
    width: '14px',
    height: '14px',
    'flex-shrink': '0',
  });
  chipIcon.addEventListener('error', () => {
    style(chipIcon, { display: 'none' });
  });

  const chipLabel = createElement('span');
  chipLabel.dir = 'auto';
  chipLabel.textContent = tabContext.title;
  chipLabel.title = tabContext.url;
  style(chipLabel, {
    'unicode-bidi': 'plaintext',
    overflow: 'hidden',
    'text-overflow': 'ellipsis',
    'white-space': 'nowrap',
    'max-width': '320px',
  });

  const chipDetach = createElement('button');
  chipDetach.type = 'button';
  chipDetach.textContent = '\u00D7';
  chipDetach.setAttribute('aria-label', translate('brainDumpModal.detachActiveTab'));
  style(chipDetach, {
    appearance: 'none',
    background: 'transparent',
    border: 'none',
    color: 'inherit',
    cursor: 'pointer',
    padding: '0 2px',
    'font-size': '14px',
    opacity: '0.7',
    'line-height': '1',
  });

  const chipRestore = createElement('button');
  chipRestore.type = 'button';
  chipRestore.textContent = translate('brainDumpModal.attachActiveTab');
  style(chipRestore, {
    appearance: 'none',
    background: 'transparent',
    border: `1px dashed ${borderColor}`,
    color: 'inherit',
    cursor: 'pointer',
    padding: '6px 10px',
    'font-size': '12px',
    'border-radius': '9999px',
    display: 'none', // hidden until detached
  });

  chip.appendChild(chipIcon);
  chip.appendChild(chipLabel);
  chip.appendChild(chipDetach);

  // Error strip (hidden until needed)
  const errorStrip = createElement('div');
  errorStrip.dir = 'auto';
  errorStrip.setAttribute('role', 'alert');
  style(errorStrip, {
    'unicode-bidi': 'plaintext',
    display: 'none',
    padding: '8px 10px',
    'border-radius': '8px',
    background: 'rgba(239, 68, 68, 0.15)',
    color: '#b91c1c',
    'font-size': '12px',
  });

  const remindLabel = createElement('label');
  style(remindLabel, {
    display: 'flex',
    'align-items': 'center',
    gap: '8px',
    'font-size': '12px',
    cursor: 'pointer',
  });
  const remindCheck = createElement('input');
  remindCheck.type = 'checkbox';
  remindLabel.append(remindCheck, translate('brainDumpModal.remindMe'));

  const reminderRow = createElement('div');
  style(reminderRow, { display: 'none', gap: '8px', 'flex-wrap': 'wrap' });
  const reminderPreset = createElement('select');
  reminderPreset.setAttribute('aria-label', translate('brainDumpModal.reminderTime'));
  const reminderDate = createElement('input');
  reminderDate.type = 'datetime-local';
  reminderDate.dir = 'ltr';
  reminderDate.setAttribute('aria-label', translate('brainDumpModal.reminderDateTime'));
  reminderDate.setAttribute('aria-describedby', 'bluetab-brain-dump-reminder-error');
  for (const control of [reminderPreset, reminderDate]) {
    style(control, {
      'box-sizing': 'border-box',
      'max-width': '100%',
      border: `1px solid ${borderColor}`,
      'border-radius': '8px',
      background: inputBg,
      padding: '6px 10px',
      'font-size': '12px',
    });
  }
  style(reminderDate, { direction: 'ltr' });
  for (const { id, label } of REMINDER_PRESETS) {
    const option = createElement('option');
    option.value = id;
    option.textContent = translate(label);
    reminderPreset.append(option);
  }
  const customOption = createElement('option');
  customOption.value = 'custom';
  customOption.textContent = translate('brainDumpModal.pickReminderTime');
  reminderPreset.append(customOption);
  reminderPreset.value = DEFAULT_REMINDER_PRESET;
  reminderRow.append(reminderPreset, reminderDate);

  const reminderError = createElement('div');
  reminderError.id = 'bluetab-brain-dump-reminder-error';
  reminderError.setAttribute('role', 'alert');
  style(reminderError, { display: 'none', 'font-size': '12px', color: isDark ? '#fca5a5' : '#b91c1c' });

  function showReminderError(invalid: boolean): void {
    reminderDate.setAttribute('aria-invalid', String(invalid));
    style(reminderError, { display: invalid ? 'block' : 'none' });
    reminderError.textContent = invalid ? translate('brainDumpModal.reminderFutureError') : '';
  }

  function updateReminderControls(): void {
    style(reminderRow, { display: remindCheck.checked ? 'flex' : 'none' });
    const custom = remindCheck.checked && reminderPreset.value === 'custom';
    style(reminderDate, { display: custom ? 'inline-block' : 'none' });
    if (custom && !reminderDate.value) reminderDate.value = toLocalDateTimeInputValue(Date.now() + 60_000);
    showReminderError(custom && !isFutureReminderTime(new Date(reminderDate.value).getTime()));
  }
  remindCheck.addEventListener('change', updateReminderControls);
  reminderPreset.addEventListener('change', updateReminderControls);
  reminderDate.addEventListener('input', () => showReminderError(!isFutureReminderTime(new Date(reminderDate.value).getTime())));
  updateReminderControls();

  // Footer hint
  const hint = createElement('div');
  hint.textContent = translate('brainDumpModal.hint');
  style(hint, {
    'font-size': '11px',
    color: mutedText,
  });

  const footerRow = createElement('div');
  style(footerRow, {
    display: 'flex',
    'align-items': 'center',
    'justify-content': 'space-between',
    gap: '12px',
    width: '100%',
  });
  const saveBtn = createElement('button');
  saveBtn.type = 'button';
  saveBtn.textContent = translate('common.save');
  style(saveBtn, {
    appearance: 'none',
    'border-radius': '9999px',
    background: 'hsl(226 68% 50%)',
    color: '#fff',
    padding: '8px 14px',
    'font-size': '12px',
    'font-weight': '500',
    display: 'none',
  });

  footerRow.appendChild(hint);
  footerRow.appendChild(summarizeBtn);
  footerRow.appendChild(saveBtn);

  // Plan 14-07 — destination picker (INTEG-11). Hidden until the SW
  // returns at least one connected integration; default selection
  // "Bluetab inbox" (value="").
  const destWrap = createElement('div');
  style(destWrap, {
    display: 'none', // shown only if there are connected integrations
    'flex-direction': 'column',
    gap: '4px',
    'font-size': '12px',
  });

  const destLabel = createElement('label');
  destLabel.textContent = translate('brainDumpModal.saveTo');
  destLabel.setAttribute('for', 'bluetab-brain-dump-dest');
  style(destLabel, {
    'font-weight': '500',
    color: mutedText,
  });

  const destSelect = createElement('select');
  destSelect.dir = 'auto';
  destSelect.id = 'bluetab-brain-dump-dest';
  destSelect.setAttribute('aria-label', translate('brainDumpModal.saveDestination'));
  style(destSelect, {
    appearance: 'auto',
    border: `1px solid ${borderColor}`,
    'border-radius': '8px',
    padding: '6px 10px',
    background: inputBg,
    color: 'inherit',
    'font-size': '12px',
    'font-family': 'inherit',
    width: '100%',
  });

  const inboxOption = createElement('option');
  inboxOption.value = '';
  inboxOption.textContent = translate('brainDumpModal.inbox');
  destSelect.appendChild(inboxOption);

  destSelect.addEventListener('change', () => {
    const v = destSelect.value;
    unavailableDestinationMessage = null;
    if (!v) {
      destinationOverride = null;
    } else {
      const parts = v.split(':');
      const integrationId = parts[0];
      const accountId = parts[1];
      const target = parts.length > 2 ? parts.slice(2).join(':') : null;
      destinationOverride = { integrationId, accountId, target };
    }
    // Show/hide calendar timing section based on destination.
    const isCal = destinationOverride?.integrationId === 'google-calendar'
      || destinationOverride?.integrationId === 'outlook-calendar';
    style(calTimingWrap, { display: isCal ? 'flex' : 'none' });
  });

  destWrap.appendChild(destLabel);
  destWrap.appendChild(destSelect);

  // Calendar timing section — shown when destination is a calendar integration.
  const calTimingWrap = createElement('div');
  style(calTimingWrap, {
    display: 'none',
    'flex-direction': 'column',
    gap: '8px',
    padding: '10px 12px',
    'border-radius': '8px',
    border: `1px solid ${borderColor}`,
    background: inputBg,
    'font-size': '12px',
  });

  const calTimingTitle = createElement('div');
  calTimingTitle.textContent = translate('brainDumpModal.eventTiming');
  style(calTimingTitle, {
    'font-weight': '500',
    'font-size': '12px',
  });

  const calRow = createElement('div');
  style(calRow, {
    display: 'flex',
    gap: '8px',
    'align-items': 'flex-end',
  });

  // Start datetime input
  const calStartWrap = createElement('div');
  style(calStartWrap, { flex: '1', display: 'flex', 'flex-direction': 'column', gap: '3px' });
  const calStartLabel = createElement('label');
  calStartLabel.textContent = translate('brainDumpModal.start');
  calStartLabel.setAttribute('for', 'bluetab-cal-start');
  style(calStartLabel, { 'font-size': '11px', color: mutedText });
  const calStartInput = createElement('input');
  calStartInput.type = 'datetime-local';
  calStartInput.dir = 'ltr';
  calStartInput.id = 'bluetab-cal-start';
  style(calStartInput, {
    direction: 'ltr',
    width: '100%',
    height: '30px',
    border: `1px solid ${borderColor}`,
    'border-radius': '6px',
    background: inputBg,
    color: 'inherit',
    'font-size': '12px',
    padding: '4px 8px',
    'font-family': 'inherit',
    'box-sizing': 'border-box',
    'color-scheme': isDark ? 'dark' : 'light',
  });
  calStartInput.value = calendarStartIso;
  calStartInput.addEventListener('change', () => {
    calendarStartIso = calStartInput.value;
  });
  calStartWrap.appendChild(calStartLabel);
  calStartWrap.appendChild(calStartInput);

  // Duration select
  const calDurWrap = createElement('div');
  style(calDurWrap, { width: '90px', display: 'flex', 'flex-direction': 'column', gap: '3px' });
  const calDurLabel = createElement('label');
  calDurLabel.textContent = translate('brainDumpModal.duration');
  calDurLabel.setAttribute('for', 'bluetab-cal-dur');
  style(calDurLabel, { 'font-size': '11px', color: mutedText });
  const calDurSelect = createElement('select');
  calDurSelect.id = 'bluetab-cal-dur';
  style(calDurSelect, {
    width: '100%',
    height: '30px',
    border: `1px solid ${borderColor}`,
    'border-radius': '6px',
    background: inputBg,
    color: 'inherit',
    'font-size': '12px',
    padding: '4px',
    'font-family': 'inherit',
    'box-sizing': 'border-box',
    outline: 'none',
    appearance: 'auto',
  });
  for (const [val, label] of [
    ['15', translate('brainDumpModal.duration15m')],
    ['30', translate('brainDumpModal.duration30m')],
    ['45', translate('brainDumpModal.duration45m')],
    ['60', translate('brainDumpModal.duration1h')],
    ['90', translate('brainDumpModal.duration1_5h')],
    ['120', translate('brainDumpModal.duration2h')],
  ]) {
    const opt = createElement('option');
    opt.value = val;
    opt.textContent = label;
    if (val === '30') opt.selected = true;
    calDurSelect.appendChild(opt);
  }
  calDurSelect.addEventListener('change', () => {
    calendarDurationMinutes = parseInt(calDurSelect.value, 10);
  });
  calDurWrap.appendChild(calDurLabel);
  calDurWrap.appendChild(calDurSelect);

  calRow.appendChild(calStartWrap);
  calRow.appendChild(calDurWrap);

  calTimingWrap.appendChild(calTimingTitle);
  calTimingWrap.appendChild(calRow);

  // Assemble
  card.appendChild(header);
  card.appendChild(destWrap);
  card.appendChild(calTimingWrap);
  card.appendChild(placeholderStyle);
  card.appendChild(textarea);
  card.appendChild(remindLabel);
  card.appendChild(reminderRow);
  card.appendChild(reminderError);
  if (!onOwnPage) card.append(chip, chipRestore);
  card.appendChild(errorStrip);
  card.appendChild(footerRow);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  let stopWatchingUpdates: (() => void) | undefined;
  // This standalone script is built with esbuild, which folds the target literal here.
  if (typeof __BLUETAB_BROWSER__ === 'undefined' || __BLUETAB_BROWSER__ !== 'firefox') {
    const reportOpen: Parameters<typeof chrome.runtime.onMessage.addListener>[0] = (message, _sender, respond) => {
      if (message?.type === 'BRAIN_DUMP_UPDATE_BUSY') respond(true);
    };
    chrome.runtime.onMessage.addListener(reportOpen);
    const lifecycle = window.setInterval(() => {
      if (!chrome.runtime?.id) close();
    }, 750);
    stopWatchingUpdates = () => {
      clearInterval(lifecycle);
      if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(reportOpen);
    };
  }

  // --- Behavior -----------------------------------------------------------

  function close(): void {
    win[MOUNT_FLAG] = false;
    stopWatchingUpdates?.();
    document.removeEventListener('keydown', onKeyDownCapture, true);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  }

  function showError(msg: string): void {
    errorStrip.textContent = msg;
    style(errorStrip, { display: 'block' });
  }

  function clearError(): void {
    style(errorStrip, { display: 'none' });
    errorStrip.textContent = '';
  }

  /** An empty note offers the summary, a written one the save button. */
  function updateActions(): void {
    const empty = textarea.value.trim().length === 0;
    style(summarizeBtn, { display: empty && canSummarizePageToDump ? 'inline-flex' : 'none' });
    style(saveBtn, { display: empty ? 'none' : 'inline-flex' });
  }

  function setSummarizePending(next: boolean): void {
    summarizeBtn.textContent = next
      ? translate('brainDumpModal.summarizing')
      : translate('brainDumpModal.summarize');
    style(summarizeBtn, { opacity: next ? '0.7' : '1' });
    style(summarizeBtn, { 'pointer-events': next ? 'none' : 'auto' });
  }

  function setAttached(next: boolean): void {
    attached = next;
    if (next) {
      style(chip, { display: 'flex' });
      style(chipRestore, { display: 'none' });
    } else {
      style(chip, { display: 'none' });
      style(chipRestore, { display: 'inline-flex' });
    }
  }

  chipDetach.addEventListener('click', () => setAttached(false));
  chipRestore.addEventListener('click', () => setAttached(true));
  closeBtn.addEventListener('click', () => { if (!savePending) close(); });

  backdrop.addEventListener('mousedown', (ev) => {
    // Only close when the user clicks directly on the backdrop, not on the card.
    if (ev.target === backdrop && !savePending) close();
  });

  function getReminderTiming(): NoteReminderTiming | undefined | null {
    if (!remindCheck.checked) return undefined;
    const preset = reminderPreset.value;
    if (isReminderPreset(preset)) return { preset };
    const fireAt = new Date(reminderDate.value).getTime();
    if (isFutureReminderTime(fireAt)) return { fireAt };
    showReminderError(true);
    reminderDate.focus();
    return null;
  }

  function submit(payload: Record<string, unknown>, summarize: boolean): void {
    if (savePending || finished) return;
    clearError();
    if (unavailableDestinationMessage) {
      showError(unavailableDestinationMessage);
      return;
    }
    const reminder = getReminderTiming();
    if (reminder === null) return;
    if (reminder) payload.reminder = reminder;

    const isCal = destinationOverride?.integrationId === 'google-calendar'
      || destinationOverride?.integrationId === 'outlook-calendar';
    if (isCal) {
      payload.calendarStartIso = calendarStartIso;
      payload.calendarDurationMinutes = calendarDurationMinutes;
    }

    savePending = true;
    textarea.readOnly = true;
    remindCheck.disabled = reminderPreset.disabled = reminderDate.disabled = true;
    if (summarize) setSummarizePending(true);
    else style(saveBtn, { opacity: '0.7' });
    const restoreControls = () => {
      savePending = false;
      textarea.readOnly = false;
      remindCheck.disabled = reminderPreset.disabled = reminderDate.disabled = false;
      if (summarize) setSummarizePending(false);
      else style(saveBtn, { opacity: '1' });
    };

    try {
      chrome.runtime.sendMessage(payload, (response?: {
        success: boolean;
        error?: string;
        code?: string;
        reminderMissing?: boolean;
      }) => {
        restoreControls();
        if (chrome.runtime.lastError) {
          showError(translate('brainDumpModal.reachError'));
          return;
        }
        if (!response?.success) {
          if (response?.code === 'invalid_reminder_time') {
            showReminderError(true);
            reminderDate.focus();
          } else {
            showError(response?.error ?? translate('brainDumpModal.saveError'));
          }
          return;
        }
        if (!summarize && !onOwnPage) {
          // Remember the attach choice used for this capture.
          void Promise.resolve().then(() => chrome.runtime.sendMessage({
            action: 'brain-dump:set-prefs',
            tabContextDefault: !!payload.tabContext,
          })).catch(() => {});
        }
        if (response.reminderMissing) {
          finished = true;
          card.replaceChildren(header, errorStrip);
          showError(translate('brainDumpModal.reminderMissing'));
          closeBtn.focus();
        } else {
          close();
        }
      });
    } catch (err) {
      restoreControls();
      showError(translate('brainDumpModal.reachError'));
      console.debug('[BlueTab][BrainDumpModal] sendMessage threw', err);
    }
  }

  function saveNote(): void {
    const text = textarea.value.trim();
    if (!text) {
      showError(translate('brainDumpModal.emptyError'));
      return;
    }
    submit({
      action: 'brain-dump:save',
      text,
      tabContext: attached ? tabContext : undefined,
      destinationOverride,
    }, false);
  }

  // Enter saves from the reminder fields too, without going back to the text.
  for (const field of [textarea, remindCheck, reminderDate] as HTMLElement[]) {
    field.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        saveNote();
      }
    });
  }
  saveBtn.addEventListener('click', saveNote);
  textarea.addEventListener('input', updateActions);

  summarizeBtn.addEventListener('click', () => {
    if (savePending || textarea.value.trim().length > 0) return;
    submit({
      action: 'brain-dump:summarize-page',
      url: tabContext.url,
      title: tabContext.title,
      html: document.documentElement?.outerHTML ?? '',
      tabContext,
      destinationOverride,
    }, true);
  });

  // Escape at capture phase — guards against host pages that swallow key events.
  function onKeyDownCapture(ev: KeyboardEvent): void {
    if (!chrome.runtime?.id) {
      close();
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (!savePending) close();
    }
  }
  document.addEventListener('keydown', onKeyDownCapture, true);

  // Seed the attach state from remembered prefs. Fire-and-forget with a
  // sensible default (attached=true) if the SW is cold / unreachable.
  try {
    chrome.runtime.sendMessage(
      { action: 'brain-dump:get-prefs' },
      (response?: { prefs?: { tabContextDefault?: boolean; reminderPreset?: unknown }; canSummarizePageToDump?: boolean }) => {
        if (chrome.runtime.lastError || finished) return;
        const next = response?.prefs?.tabContextDefault;
        if (typeof next === 'boolean' && !onOwnPage) setAttached(next);
        const preset = response?.prefs?.reminderPreset;
        if (!remindCheck.checked && isReminderPreset(preset)) reminderPreset.value = preset;
        canSummarizePageToDump = !onOwnPage && response?.canSummarizePageToDump === true;
        updateActions();
      },
    );
  } catch {
    // Content script isolated from SW at the moment — keep the default.
  }

  // Plan 14-07 — fetch connected integrations to populate the destination
  // dropdown. Hide the dropdown when the user has no integrations.
  try {
    chrome.runtime.sendMessage(
      { action: 'brain-dump:get-integrations' },
      (response?: {
        destinations?: Array<{
          key: string;
          integrationId: string;
          accountId: string;
          accountLabel: string;
          target: string | null;
          label: string;
        }>;
        destinationOverride?: { integrationId: string; accountId: string; target?: string | null } | null;
        unavailableDestinationMessage?: string | null;
      }) => {
        if (chrome.runtime.lastError || finished) return;
        const list = response?.destinations ?? [];
        const saved = response?.destinationOverride;
        const unavailableMessage = saved
          ? response?.unavailableDestinationMessage ?? null
          : null;
        if (list.length === 0 && !unavailableMessage) {
          style(destWrap, { display: 'none' });
          return;
        }
        for (const d of list) {
          const opt = createElement('option');
          opt.dir = 'auto';
          opt.value = d.key;
          opt.textContent = d.label;
          destSelect.appendChild(opt);
        }
        // Apply remembered destination, if any.
        if (saved) {
          const savedKey = saved.target
            ? `${saved.integrationId}:${saved.accountId}:${saved.target}`
            : `${saved.integrationId}:${saved.accountId}`;
          if (unavailableMessage) {
            const unavailableOption = createElement('option');
            unavailableOption.dir = 'auto';
            unavailableOption.value = savedKey;
            unavailableOption.textContent = unavailableMessage;
            unavailableOption.disabled = true;
            destSelect.appendChild(unavailableOption);
            destSelect.value = savedKey;
            destinationOverride = saved;
            unavailableDestinationMessage = unavailableMessage;
            showError(unavailableMessage);
          } else if (Array.from(destSelect.options).some((o) => o.value === savedKey)) {
            destSelect.value = savedKey;
            destinationOverride = saved;
            // Programmatic value set doesn't fire 'change' — sync calTimingWrap manually.
            const isCal = saved.integrationId === 'google-calendar' || saved.integrationId === 'outlook-calendar';
            style(calTimingWrap, { display: isCal ? 'flex' : 'none' });
          }
        }
        style(destWrap, { display: 'flex' });
        updateActions();
      },
    );
  } catch {
    // Non-critical — leave dropdown hidden.
  }

  // Initial focus — the whole point of the shortcut is that the user can
  // start typing immediately.
  updateActions();
  requestAnimationFrame(() => textarea.focus());
})();
