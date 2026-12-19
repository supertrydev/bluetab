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
    ['en', 'Previous versions', 'Backups now include notes, reminders, protected archives and settings, and restoring one keeps everything you added since.'],
    ['tr', '\u00d6nceki s\u00fcr\u00fcmler', 'Yedekler art\u0131k notlar\u0131n\u0131, hat\u0131rlat\u0131c\u0131lar\u0131n\u0131, parolal\u0131 ar\u015fivlerini ve ayarlar\u0131n\u0131 da i\u00e7erir; geri y\u00fckledi\u011finde sonradan eklediklerin silinmez.'],
    ['es', 'Versiones anteriores', 'Las copias de seguridad ahora incluyen notas, recordatorios, archivos protegidos y ajustes, y al restaurarlas se conserva todo lo que añadiste después.'],
    ['pt-BR', 'Versões anteriores', 'Os backups agora incluem notas, lembretes, arquivos protegidos e configura\u00e7ões, e a restaura\u00e7ão mantém tudo o que você adicionou depois.'],
    ['id', 'Versi sebelumnya', 'Cadangan kini mencakup catatan, pengingat, arsip terlindungi, dan pengaturan, dan memulihkannya tetap menyimpan semua yang Anda tambahkan setelahnya.'],
    ['ar', 'الإصدارات السابقة', 'تشمل النسخ الاحتياطية الآن الملاحظات والتذكيرات والأرشيفات المحمية والإعدادات، وتحافظ الاستعادة على كل ما أضفته بعدها.'],
  ])('shows the releases newest first and localized notes in %s', async (language, label, firstItem) => {
    const panel = await openChangelog(language);
    expect(Array.from(panel.querySelectorAll('h3'), heading => heading.textContent)).toEqual(['v2.3.0', 'v2.2.0', 'v2.1.0', 'v2.0.0', 'v1.0.7']);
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
      'Backups now include notes, reminders, protected archives and settings, and restoring one keeps everything you added since.',
      'Cloud Sync (Pro) now covers feeds, starred articles and archives without a password.',
      'Chrome and Brave apply updates without a restart and show Bluetab\'s notifications again.',
      'Items you delete on one device stay deleted on the others, and Visible Tab Limit always takes effect at once.',
    ]);
  });

  it.each(['2.3.0', '2.2.0', '2.1.0', '2.0.0', '1.0.7'])('opens Changes and focuses version %s from the notification URL', async (version) => {
    window.history.replaceState(null, '', `#help?tab=changelog&version=${version}`);
    await initI18n({ language: 'en' });
    await act(async () => root.render(<HelpPage sidebarTrigger={null} />));
    const activeTab = container.querySelector('[role="tab"][aria-selected="true"]');
    expect(activeTab?.textContent).toBe('Changes');
    expect(document.activeElement?.textContent).toBe(`v${version}`);
  });
});
