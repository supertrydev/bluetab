/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18n, type SupportedLanguage } from '@/i18n';
import { HelpPage } from './HelpPage';

describe('Help changelog', () => {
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
    ['en', 'Previous versions', 'Bluetab has a new look with consistent colors, controls and text.'],
    ['tr', '\u00d6nceki s\u00fcr\u00fcmler', "Bluetab'in yeni g\u00f6r\u00fcn\u00fcm\u00fcnde renkler, kontroller ve yaz\u0131lar her ekranda uyumlu."],
    ['es', 'Versiones anteriores', 'Bluetab estrena un diseño con colores, controles y textos coherentes.'],
    ['pt-BR', 'Versões anteriores', 'O Bluetab está de cara nova, com cores, controles e textos consistentes.'],
    ['id', 'Versi sebelumnya', 'Bluetab tampil baru dengan warna, kontrol, dan teks yang konsisten.'],
    ['ar', 'الإصدارات السابقة', 'أصبح لـ Bluetab مظهر جديد بألوان وعناصر تحكم ونصوص متناسقة.'],
  ])('shows the releases newest first and localized notes in %s', async (language, label, firstItem) => {
    const panel = await openChangelog(language);
    expect(Array.from(panel.querySelectorAll('h3'), heading => heading.textContent)).toEqual(['v2.0.0', 'v1.0.7']);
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

  it('renders the four user-facing release notes', async () => {
    const panel = await openChangelog('en');
    expect(Array.from(panel.querySelector('ul')!.querySelectorAll('li'), item => item.textContent)).toEqual([
      'Bluetab has a new look with consistent colors, controls and text.',
      'Organize feeds in folders and read articles in the new reader.',
      'Statistics shows active time by site, hour, day or month.',
      'Group open tabs with Pro Organize and sign in to Bluet directly in your browser.',
    ]);
  });

  it.each(['2.0.0', '1.0.7'])('opens Changes and focuses version %s from the notification URL', async (version) => {
    window.history.replaceState(null, '', `#help?tab=changelog&version=${version}`);
    await initI18n({ language: 'en' });
    await act(async () => root.render(<HelpPage sidebarTrigger={null} />));
    const activeTab = container.querySelector('[role="tab"][aria-selected="true"]');
    expect(activeTab?.textContent).toBe('Changes');
    expect(document.activeElement?.textContent).toBe(`v${version}`);
  });
});
