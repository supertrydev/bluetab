/** @jest-environment jsdom */
import { BRAIN_DUMP_STRINGS } from '../i18n/brain-dump-strings';

beforeEach(() => {
  jest.resetModules();
  jest.mocked(chrome.runtime.sendMessage).mockReset();
  document.body.innerHTML = '';
  document.documentElement.lang = 'fr';
  document.documentElement.dir = 'ltr';
  delete (window as any).__bluetabBrainDumpModalOpen;
});
afterEach(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
});

async function mountModal(reminderPreset?: string, canSummarizePageToDump = false) {
  const send = chrome.runtime.sendMessage as jest.Mock;
  send.mockImplementation((message, respond) => {
    if (message.action === 'brain-dump:get-presentation') return Promise.resolve(null);
    if (message.action === 'brain-dump:get-prefs') respond?.({ prefs: { reminderPreset }, canSummarizePageToDump });
    return undefined;
  });
  require('./brain-dump-modal');
  await new Promise(resolve => setTimeout(resolve, 0));
  return {
    send,
    backdrop: document.querySelector<HTMLElement>('[data-bluetab-brain-dump="backdrop"]')!,
    textarea: document.querySelector('textarea')!,
    check: document.querySelector<HTMLInputElement>('input[type="checkbox"]')!,
    preset: document.querySelector<HTMLSelectElement>('select[aria-label="Reminder time"]')!,
    date: document.querySelector<HTMLInputElement>('input[aria-label="Date and time"]')!,
  };
}

function enter(textarea: HTMLTextAreaElement) {
  textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

it('keeps inline resets and control styles important against hostile page CSS', async () => {
  const hostile = document.createElement('style');
  hostile.textContent = 'textarea, input, button, div, *:focus-visible { outline: 3px solid white !important; border: 9px solid white !important; background: red !important; color: green !important; font-size: 60px !important; padding: 60px !important; display: none !important; }';
  document.head.append(hostile);
  try {
    const { backdrop, textarea, check } = await mountModal();
    expect(backdrop.style.getPropertyValue('all')).toBe('initial');
    expect(backdrop.style.getPropertyPriority('all')).toBe('important');
    for (const child of backdrop.querySelectorAll<HTMLElement>('*')) {
      expect(child.style.getPropertyValue('all')).toBe('unset');
      expect(child.style.getPropertyPriority('all')).toBe('important');
      expect(child.style.getPropertyPriority('display')).toBe('important');
    }
    textarea.focus();
    expect(textarea.style.outline).toBe('none');
    expect(textarea.style.borderColor).toBeTruthy();
    for (const property of ['outline', 'border', 'border-color', 'background', 'color', 'font-size', 'padding', 'display']) {
      expect(textarea.style.getPropertyPriority(property)).toBe('important');
    }
    expect(check.style.appearance).toBe('auto');
    check.click();
    expect(check.closest('label')?.nextElementSibling).toHaveProperty('style.display', 'flex');
  } finally {
    hostile.remove();
  }
});

it('leaves the checkbox off even with a remembered preset, and Enter saves notes without a reminder', async () => {
  const { textarea, check, preset, send } = await mountModal('hours2');
  expect(check.checked).toBe(false);
  expect(preset.value).toBe('hours2');
  textarea.value = 'No reminder';
  enter(textarea);
  const [payload, respond] = send.mock.calls.find(([message]) => message.action === 'brain-dump:save')!;
  expect(payload).not.toHaveProperty('reminder');
  respond({ success: true });
});

it('saves with the button, or with Enter from the checkbox, without going back to the text', async () => {
  const { textarea, check, send, backdrop } = await mountModal();
  const button = [...backdrop.querySelectorAll('button')].find(item => item.textContent === 'Save')!;
  expect(button.style.display).toBe('none');
  textarea.value = 'Call the dentist';
  textarea.dispatchEvent(new Event('input'));
  expect(button.style.display).toBe('inline-flex');
  check.click();
  const saves = () => send.mock.calls.filter(([message]) => message.action === 'brain-dump:save');
  check.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(saves()).toHaveLength(1);
  saves()[0][1]({ success: false });
  button.click();
  expect(saves()).toHaveLength(2);
  expect(saves()[1][0]).toMatchObject({ text: 'Call the dentist', reminder: { preset: 'minutes30' } });
  saves()[1][1]({ success: true });
});

it('blocks a past date, then sends the chosen preset and keeps a partial success from being resubmitted', async () => {
  const { textarea, check, preset, date, send, backdrop } = await mountModal();
  textarea.value = 'Keep this thought';
  check.click();
  preset.value = 'custom';
  preset.dispatchEvent(new Event('change'));
  date.value = '2020-01-01T09:00';
  date.dispatchEvent(new Event('input'));
  enter(textarea);
  expect(date.getAttribute('aria-invalid')).toBe('true');
  expect(backdrop.textContent).toContain('Choose a future time.');
  const saves = () => send.mock.calls.filter(([message]) => message.action === 'brain-dump:save');
  expect(saves()).toHaveLength(0);

  preset.value = 'hour1';
  preset.dispatchEvent(new Event('change'));
  enter(textarea);
  enter(textarea);
  expect(saves()).toHaveLength(1);
  expect(saves()[0][0].reminder).toEqual({ preset: 'hour1' });
  saves()[0][1]({ success: true, reminderMissing: true });
  expect(backdrop.textContent).toContain('Note saved. Reminder could not be set.');
  expect(backdrop.querySelector('textarea')).toBeNull();
  enter(textarea);
  expect(saves()).toHaveLength(1);
});

it('passes the reminder timing to the worker when summarizing a page', async () => {
  const { backdrop, check, send } = await mountModal('tomorrow9am', true);
  check.click();
  const summary = [...backdrop.querySelectorAll('button')].find(button => button.textContent === 'Summarize page to Dump')!;
  summary.click();
  const [payload, respond] = send.mock.calls.find(([message]) => message.action === 'brain-dump:summarize-page')!;
  expect(payload.reminder).toEqual({ preset: 'tomorrow9am' });
  respond({ success: true });
});

it('mounts translated RTL content without changing the host document locale', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue({
    language: 'ar', direction: 'rtl',
    strings: { ...BRAIN_DUMP_STRINGS, 'brainDumpModal.title': 'Localized capture' },
  });
  require('./brain-dump-modal');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const backdrop = document.querySelector<HTMLElement>('[data-bluetab-brain-dump="backdrop"]');
  expect(backdrop?.lang).toBe('ar');
  expect(backdrop?.dir).toBe('rtl');
  expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Localized capture');
  expect(document.documentElement.lang).toBe('fr');
  expect(document.documentElement.dir).toBe('ltr');
});

it('opens with the English subset when the worker cannot reply', async () => {
  (chrome.runtime.sendMessage as jest.Mock).mockImplementation((message) => {
    if (message.action === 'brain-dump:get-presentation') return Promise.reject(new Error('Worker unavailable'));
    return undefined;
  });
  require('./brain-dump-modal');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.querySelector<HTMLElement>('[data-bluetab-brain-dump="backdrop"]')?.lang).toBe('en');
  expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(BRAIN_DUMP_STRINGS['brainDumpModal.title']);
});
