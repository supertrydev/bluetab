/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18n, type SupportedLanguage } from '@/i18n';
import { HelpPage } from './HelpPage';

describe('Help page', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('uses browser assignments and links the examples to Quick search settings', async () => {
    const getAll = jest.fn(async () => [{ name: 'quick-search', shortcut: 'Alt+J' }]);
    Object.assign(chrome, { commands: { getAll } });
    await initI18n({ language: 'en' });
    await act(async () => root.render(<HelpPage sidebarTrigger={null} />));
    const tab = container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1];
    await act(async () => {
      tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    });
    const panel = container.querySelector('[role=tabpanel]:not([hidden])')!;
    expect(panel.querySelector('dl')?.textContent).toContain('AltJ');
    expect(panel.querySelector('dl')?.textContent).not.toContain('AltK');
    expect(panel.querySelector('dl button')?.textContent).toBe('Set a shortcut');
    expect(panel.querySelector('section a')?.getAttribute('href')).toContain('#quick-search');
    expect(panel.textContent).toContain('yt cats');
    getAll.mockResolvedValue([]);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(panel.querySelector('dl')?.querySelector('kbd')).toBeNull();
  });

  async function openChangelog(language: SupportedLanguage): Promise<HTMLElement> {
    await initI18n({ language });
    await act(async () => root.render(<HelpPage sidebarTrigger={null} />));
    const tab = container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2];
    await act(async () => {
      tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    });
    const panel = document.getElementById(tab.getAttribute('aria-controls')!);
    if (!panel) throw new Error('Changelog panel not rendered');
    expect(tab.getAttribute('aria-selected')).toBe('true');
    return panel;
  }

  it.each<[SupportedLanguage, string, string]>([
    ['en', 'Previous versions', 'Quick search (Alt+K) finds open tabs, saved tabs, notes and archives from any page, and runs commands.'],
    ['tr', '\u00d6nceki s\u00fcr\u00fcmler', 'H\u0131zl\u0131 arama (Alt+K) a\u00e7\u0131k sekmeleri, kay\u0131tl\u0131 sekmeleri, notlar\u0131 ve ar\u015fivleri her sayfadan bulur; komutlar\u0131 da \u00e7al\u0131\u015ft\u0131r\u0131r.'],
    ['es', 'Versiones anteriores', 'La búsqueda rápida (Alt+K) encuentra pestañas abiertas, pestañas guardadas, notas y archivos desde cualquier página, y ejecuta comandos.'],
    ['pt-BR', 'Versões anteriores', 'A busca rápida (Alt+K) encontra abas abertas, abas salvas, notas e arquivos em qualquer página, e executa comandos.'],
    ['id', 'Versi sebelumnya', 'Pencarian cepat (Alt+K) menemukan tab terbuka, tab tersimpan, catatan, dan arsip dari halaman mana pun, serta menjalankan perintah.'],
    ['ar', 'الإصدارات السابقة', 'يعثر البحث السريع (Alt+K) على علامات التبويب المفتوحة والمحفوظة والملاحظات والأرشيفات من أي صفحة، وينفّذ الأوامر.'],
  ])('shows the releases newest first and localized notes in %s', async (language, label, firstItem) => {
    const panel = await openChangelog(language);
    expect(Array.from(panel.querySelectorAll('h3'), heading => heading.textContent)).toEqual(['v2.4.0', 'v2.3.0', 'v2.2.0', 'v2.1.0', 'v2.0.0', 'v1.0.7']);
    expect(panel.textContent).toContain('2026-11');
    const items = Array.from(panel.querySelector('ul')!.querySelectorAll('li'), item => item.textContent);
    expect(items).toHaveLength(4);
    expect(items[0]).toBe(firstItem);
    for (const item of items) {
      expect(item?.trim()).toBeTruthy();
      expect(item).not.toContain('options.helpPage.');
    }
    const link = panel.querySelector('a');
    expect(link?.textContent).toBe(label);
    expect(link?.getAttribute('href')).toBe('https://github.com/supertrydev/bluetab/releases');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('renders the user-facing notes of the newest release', async () => {
    const panel = await openChangelog('en');
    expect(Array.from(panel.querySelector('ul')!.querySelectorAll('li'), item => item.textContent)).toEqual([
      'Quick search (Alt+K) finds open tabs, saved tabs, notes and archives from any page, and runs commands.',
      'The custom new tab page is redesigned: quick search, a quick note, your next reminders and last groups on a soft colour background.',
      'Saving keeps your browser tab groups, and saved tabs keep their full address.',
      'Point at the floating button to see your notes for that page, and set a reminder while you write one.',
    ]);
  });

  it.each(['2.4.0', '2.3.0', '2.2.0', '2.1.0', '2.0.0', '1.0.7'])('opens Changes and focuses version %s from the notification URL', async (version) => {
    window.history.replaceState(null, '', `#help?tab=changelog&version=${version}`);
    await initI18n({ language: 'en' });
    await act(async () => root.render(<HelpPage sidebarTrigger={null} />));
    const activeTab = container.querySelector('[role="tab"][aria-selected="true"]');
    expect(activeTab?.textContent).toBe('Changes');
    expect(document.activeElement?.textContent).toBe(`v${version}`);
  });
});
