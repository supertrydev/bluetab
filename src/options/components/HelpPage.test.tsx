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
    ['en', 'Previous versions', 'Browse archives on a timeline and filter them by date, protection or tag.'],
    ['tr', '\u00d6nceki s\u00fcr\u00fcmler', 'Ar\u015fivlerini zaman \u00e7izelgesinde gez; tarihe, korumaya veya etikete g\u00f6re s\u00fcz.'],
    ['es', 'Versiones anteriores', 'Explora los archivos en una línea de tiempo y fíltralos por fecha, protección o etiqueta.'],
    ['pt-BR', 'Versões anteriores', 'Navegue pelos arquivos em uma linha do tempo e filtre por data, prote\u00e7ão ou etiqueta.'],
    ['id', 'Versi sebelumnya', 'Jelajahi arsip dalam linimasa dan saring menurut tanggal, perlindungan, atau tag.'],
    ['ar', 'الإصدارات السابقة', 'تصفّح الأرشيف على خط زمني وصفِّه حسب التاريخ أو الحماية أو الوسم.'],
  ])('shows the releases newest first and localized notes in %s', async (language, label, firstItem) => {
    const panel = await openChangelog(language);
    expect(Array.from(panel.querySelectorAll('h3'), heading => heading.textContent)).toEqual(['v2.2.0', 'v2.1.0', 'v2.0.0', 'v1.0.7']);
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
      'Browse archives on a timeline and filter them by date, protection or tag.',
      'Brain Dump keeps every note; it no longer removes the oldest after 200.',
      'Changes from AI apps made while Bluetab was closed are applied the next time it opens.',
      'Restoring a backup brings back what is missing and leaves everything else as it is.',
    ]);
  });

  it.each(['2.2.0', '2.1.0', '2.0.0', '1.0.7'])('opens Changes and focuses version %s from the notification URL', async (version) => {
    window.history.replaceState(null, '', `#help?tab=changelog&version=${version}`);
    await initI18n({ language: 'en' });
    await act(async () => root.render(<HelpPage sidebarTrigger={null} />));
    const activeTab = container.querySelector('[role="tab"][aria-selected="true"]');
    expect(activeTab?.textContent).toBe('Changes');
    expect(document.activeElement?.textContent).toBe(`v${version}`);
  });
});
