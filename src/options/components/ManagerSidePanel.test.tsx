/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss, { parse, type Rule } from 'postcss';
import { useIsMobile } from '@/hooks/use-mobile';
import { useBrainDumpFocusRequest } from '@/sidepanel/hooks/useBrainDumpFocusRequest';
import { Storage } from '@/utils/storage';
import { ManagerMasonry } from './ManagerMasonry';
import { ManagerSidePanel } from './ManagerSidePanel';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@radix-ui/react-direction', () => ({
    useDirection: () => document.documentElement.dir || 'ltr',
}));
// The package's CommonJS entry fails to load in Jest. The build uses its ES module.
jest.mock('react-responsive-masonry', () => ({
    __esModule: true,
    default: ({ columnsCount }: { columnsCount: number }) => <output data-columns={columnsCount} />,
}));

describe('manager side panel', () => {
    let host: HTMLDivElement;
    let root: Root;

    beforeAll(() => {
        Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    });

    beforeEach(() => {
        localStorage.clear();
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        document.documentElement.dir = 'ltr';
        chrome.tabs.getCurrent = jest.fn().mockResolvedValue({ id: 32 });
        (chrome.storage.session.get as jest.Mock).mockResolvedValue({});
        jest.mocked(chrome.storage.onChanged.addListener).mockClear();
    });

    afterEach(() => {
        act(() => root.unmount());
        host.remove();
    });

    function render(enabled = true, children: ReactNode = <main>Groups</main>) {
        act(() => root.render(<ManagerSidePanel enabled={enabled}>{children}</ManagerSidePanel>));
    }

    function reload() {
        act(() => root.unmount());
        root = createRoot(host);
        render();
    }

    it('leaves the manager by itself when the setting is off', () => {
        render(false);
        expect(host.textContent).toBe('Groups');
        expect(host.querySelector('iframe')).toBeNull();
    });

    it('follows the stored setting for manager pages without their own settings state', async () => {
        const settings = jest.spyOn(Storage, 'get').mockResolvedValueOnce({ showSidePanelInManager: true });
        try {
            await act(async () => root.render(<ManagerSidePanel><main>Flow</main></ManagerSidePanel>));
            expect(settings).toHaveBeenCalledWith('settings');
            expect(host.querySelector('iframe')).not.toBeNull();

            const listeners = jest.mocked(chrome.storage.onChanged.addListener).mock.calls;
            act(() => listeners.forEach(([onChanged]) => onChanged({ settings: { newValue: { showSidePanelInManager: false } } }, 'local')));
            expect(host.querySelector('iframe')).toBeNull();
            expect(host.querySelector('main')?.textContent).toBe('Flow');
        } finally {
            settings.mockRestore();
        }
    });

    it('has no standalone Brain Dump route or navigation entry in the manager', () => {
        for (const file of ['../main.tsx', '../../components/app-sidebar.tsx', '../../components/nav-main.tsx']) {
            const source = readFileSync(resolve(__dirname, file), 'utf8');
            expect(source).not.toMatch(/["']#?brain-dump["']/);
        }
    });

    it('shows the extension side panel at the inline end and remembers collapse', () => {
        render();
        expect(host.querySelector('iframe')?.getAttribute('src')).toContain('src/sidepanel/index.html?embedded=manager');
        const toggle = host.querySelector<HTMLButtonElement>('[aria-expanded]')!;
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        act(() => toggle.click());
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        reload();
        expect(host.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false');
    });

    it.each(['ltr', 'rtl'])('uses the manager header height and themed border in both panel states (%s)', (dir) => {
        document.documentElement.dir = dir;
        render();
        const panel = host.querySelector('.manager-side-panel')!;
        const bar = panel.firstElementChild!;
        const toggle = bar.querySelector('button')!;
        const groupsHeader = readFileSync(resolve(__dirname, 'GroupListView.tsx'), 'utf8')
            .match(/className="(manager-groups-header [^"]+)"/)?.[1];
        expect(groupsHeader?.split(' ')).toEqual(expect.arrayContaining(['manager-lg:h-16', 'border-b', 'border-border-glass']));
        expect(panel.className).not.toMatch(/\bborder-[se]\b/);
        for (const collapsed of ['false', 'true']) {
            expect(panel.getAttribute('data-collapsed')).toBe(collapsed);
            expect(bar.className.split(' ')).toEqual(expect.arrayContaining(['h-16', 'items-center', 'border-b', 'border-border-glass']));
            act(() => toggle.click());
        }
    });

    describe('manager width', () => {
        let resize: ResizeObserverCallback;
        const disconnect = jest.fn();
        const observe = jest.fn();
        const viewportWidth = window.innerWidth;
        const originalResizeObserver = globalThis.ResizeObserver;
        const originalMatchMedia = window.matchMedia;

        beforeEach(() => {
            window.innerWidth = 1850;
            window.matchMedia = jest.fn().mockReturnValue({ addEventListener: jest.fn(), removeEventListener: jest.fn() });
            globalThis.ResizeObserver = jest.fn().mockImplementation((callback: ResizeObserverCallback) => {
                resize = callback;
                return { observe, disconnect };
            });
        });

        afterEach(() => {
            window.innerWidth = viewportWidth;
            window.matchMedia = originalMatchMedia;
            globalThis.ResizeObserver = originalResizeObserver;
            observe.mockClear();
            disconnect.mockClear();
        });

        function resizeManager(width: number) {
            const content = host.querySelector('.manager-side-panel-content');
            expect(observe).toHaveBeenCalledWith(content);
            act(() => resize([{ target: content, contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver));
        }

        it('changes masonry columns as the docked panel resizes, collapses, and turns off', () => {
            const children = <div id="masonry-probe"><ManagerMasonry sequential><div>Group</div></ManagerMasonry></div>;
            const columns = () => Number(host.querySelector('#masonry-probe output')?.getAttribute('data-columns'));

            render(true, children);
            for (const [width, count] of [[899, 1], [900, 1], [901, 2], [1350, 2], [1351, 3], [1800, 3], [1801, 4]]) {
                resizeManager(width);
                expect(columns()).toBe(count);
            }

            const handle = host.querySelector<HTMLElement>('[role=separator]')!;
            act(() => handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
            resizeManager(1230);
            expect(columns()).toBe(2);

            const toggle = host.querySelector<HTMLButtonElement>('[aria-expanded]')!;
            act(() => toggle.click());
            resizeManager(1806);
            expect(columns()).toBe(4);
            act(() => toggle.click());
            resizeManager(1230);
            expect(columns()).toBe(2);

            render(false, children);
            expect(columns()).toBe(4);
            expect(disconnect).toHaveBeenCalled();
            window.innerWidth = 1350;
            act(() => window.dispatchEvent(new Event('resize')));
            expect(columns()).toBe(2);
        });

        it('switches the manager sidebar at 768px while the window stays wide', () => {
            function MobileProbe() {
                return <output>{useIsMobile() ? 'mobile' : 'desktop'}</output>;
            }

            window.innerWidth = 1160;
            render(true, <MobileProbe />);
            const output = host.querySelector('output');
            resizeManager(768);
            expect(output?.textContent).toBe('desktop');
            resizeManager(767);
            expect(output?.textContent).toBe('mobile');
            render(false, <MobileProbe />);
            expect(output?.textContent).toBe('desktop');
        });
    });

    it('generates manager variants from the viewport thresholds and keeps the fallback outside the docked content', async () => {
        const tailwind = require('tailwindcss');
        const config = require('../../../tailwind.config.cjs');
        const screens = Object.entries(config.theme.screens);
        const result = await postcss(tailwind({
            ...config,
            content: [{ raw: screens.map(([name]) => `manager-${name}:flex`).join(' ') }],
        })).process('@tailwind utilities;', { from: undefined });

        for (const [name, threshold] of screens) {
            const selector = `.manager-${name}\\:flex`;
            const rules: string[] = [];
            result.root.walkRules((rule) => {
                if (!rule.selector.startsWith(selector) || rule.parent?.type !== 'atrule') return;
                rules.push(`@${rule.parent.name} ${rule.parent.params} ${rule.selector}`);
            });
            expect(rules).toEqual(expect.arrayContaining([
                `@container manager (min-width: ${threshold}) ${selector}`,
                `@media (min-width: ${threshold}) ${selector}:where(:not(.manager-side-panel-layout > .manager-side-panel-content *))`,
            ]));
        }

        const css = parse(readFileSync(resolve(__dirname, '../../styles/options-layout.css'), 'utf8'));
        const containers: string[] = [];
        css.walkRules('.manager-side-panel-layout > .manager-side-panel-content', (rule) => {
            rule.walkDecls('container', (decl) => { containers.push(decl.value); });
        });
        expect(containers).toContain('manager / inline-size');
    });

    it('pins the narrow overlay to the top and logical window edge', () => {
        const css = parse(readFileSync(resolve(__dirname, '../../styles/options-layout.css'), 'utf8'));
        const overlay = new Map<string, string>();
        css.walkAtRules('media', (media) => {
            if (media.params !== '(width < 1024px)') return;
            media.walkRules('.manager-side-panel', (rule: Rule) => {
                rule.walkDecls((decl) => { overlay.set(decl.prop, decl.value); });
            });
        });
        expect(overlay.get('position')).toBe('fixed');
        expect(overlay.get('inset-block')).toBe('0');
        expect(overlay.get('inset-inline-end')).toBe('0');
    });

    it('uses RTL and remembers a keyboard resize', () => {
        document.documentElement.dir = 'rtl';
        render();
        const layout = host.querySelector<HTMLElement>('.manager-side-panel-layout')!;
        expect(layout.dir).toBe('rtl');
        const handle = host.querySelector<HTMLElement>('[role=separator]')!;
        const width = Number(handle.getAttribute('aria-valuenow'));
        act(() => handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
        expect(handle.getAttribute('aria-valuenow')).toBe(String(width + 16));
        reload();
        expect(host.querySelector('[role=separator]')?.getAttribute('aria-valuenow')).toBe(String(width + 16));
    });

    it('expands on a fresh Dump request for this tab only', async () => {
        localStorage.setItem('bluetab.managerSidePanelLayout', JSON.stringify({ collapsed: true, width: 480 }));
        await act(async () => render());
        const toggle = host.querySelector<HTMLButtonElement>('[aria-expanded]')!;
        const listener = jest.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0];
        const request = { newValue: { entryId: 'note', requestedAt: Date.now() } };
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        act(() => listener({ 'managerBrainDumpFocus:16': request, 'brainDumpFocus:32': request }, 'session'));
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        act(() => listener({ 'managerBrainDumpFocus:32': request }, 'session'));
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(host.querySelector('iframe')?.hidden).toBe(false);
        expect(host.querySelector('[role=separator]')?.getAttribute('aria-valuenow')).toBe('480');
    });

    it('shows the panel for one request while the setting is off, until it is closed', async () => {
        const saved = JSON.stringify({ collapsed: true, width: 480 });
        localStorage.setItem('bluetab.managerSidePanelLayout', saved);
        await act(async () => render(false));
        expect(host.querySelector('iframe')).toBeNull();
        const listener = jest.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0];
        const send = (requestedAt: number) => act(() => listener({
            'managerBrainDumpFocus:32': { newValue: { entryId: 'note', requestedAt } },
        }, 'session'));
        const now = Date.now();
        send(now);
        expect(host.querySelector('iframe')?.hidden).toBe(false);
        act(() => host.querySelector<HTMLButtonElement>('[aria-expanded]')!.click());
        expect(host.querySelector('iframe')).toBeNull();
        expect(localStorage.getItem('bluetab.managerSidePanelLayout')).toBe(saved);
        send(now + 1);
        expect(host.querySelector('iframe')).not.toBeNull();
    });

    it('expands when a request was queued before the manager mounted', async () => {
        localStorage.setItem('bluetab.managerSidePanelLayout', JSON.stringify({ collapsed: true }));
        (chrome.storage.session.get as jest.Mock).mockResolvedValue({
            'managerBrainDumpFocus:32': { entryId: 'note', requestedAt: Date.now() },
        });
        await act(async () => render());
        expect(host.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true');
    });

    it('waits for the embedded frame to be visible before delivering note focus', async () => {
        function EmbeddedPanel() {
            return <output>{useBrainDumpFocusRequest('manager')?.entryId}</output>;
        }

        const frame = document.createElement('iframe');
        frame.hidden = true;
        const frameElement = jest.spyOn(window, 'frameElement', 'get').mockReturnValue(frame);
        (chrome.storage.session.get as jest.Mock).mockResolvedValue({
            'managerBrainDumpFocus:32': { entryId: 'note', requestedAt: Date.now() },
        });
        try {
            await act(async () => root.render(<EmbeddedPanel />));
            expect(host.querySelector('output')?.textContent).toBe('');
            await act(async () => { frame.hidden = false; });
            expect(host.querySelector('output')?.textContent).toBe('note');
        } finally {
            frameElement.mockRestore();
        }
    });
});
