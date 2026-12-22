import type { Settings } from '../types/models';
import { Storage } from './storage';

export type Theme = 'light' | 'dark' | 'system';

export class ThemeManager {
    private static mediaQuery: MediaQueryList | undefined;

    private static getMediaQuery() {
        return this.mediaQuery ??= window.matchMedia('(prefers-color-scheme: dark)');
    }

    static async setStoredTheme(theme: Theme) {
        await Storage.atomicUpdate<Settings>('settings', async current => ({
            ...(current ?? await Storage.getSettings()), theme,
        }), null, { throwOnError: true });
    }

    static applyTheme(theme: Theme) {
        const isDark = this.isDarkMode(theme);

        if (isDark) {
            document.documentElement.classList.add('dark');
        } else {
            document.documentElement.classList.remove('dark');
        }

        // Keep sessionStorage in sync so theme-preload.js can apply instantly on next load
        try { sessionStorage.setItem('bluetab-theme', isDark ? 'dark' : 'light'); } catch(e) {}
    }

    static isDarkMode(theme: Theme): boolean {
        switch (theme) {
            case 'dark':
                return true;
            case 'light':
                return false;
            case 'system':
                return this.getMediaQuery().matches;
            default:
                return false;
        }
    }

    static async getCurrentTheme(): Promise<Theme> {
        const settings = await Storage.get<Settings>('settings');
        return settings?.theme || 'system';
    }

    static async initializeTheme(settings?: Settings) {
        const theme = settings?.theme || await this.getCurrentTheme();
        this.applyTheme(theme);

        // Listen for system theme changes
        this.getMediaQuery().addEventListener('change', () => {
            this.getCurrentTheme().then(currentTheme => {
                if (currentTheme === 'system') {
                    this.applyTheme('system');
                }
            });
        });
    }
}

export default ThemeManager;