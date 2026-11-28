import { getBrainDumpPageUrl } from './useBrainDumpPageUrl';

const manager = 'chrome-extension://example/src/options/index.html';
const panel = 'chrome-extension://example/src/sidepanel/index.html';
const site = 'https://example.com/page';

it('follows the active web tab when switching sites or opening an internal browser page', () => {
    expect(getBrainDumpPageUrl([{ active: true, url: site }], [manager, panel])).toBe(site);
    expect(getBrainDumpPageUrl([{ active: true, url: 'https://other.example/' }], [manager, panel])).toBe('https://other.example/');
    expect(getBrainDumpPageUrl([{ active: true, url: 'about:blank' }], [manager, panel])).toBe('');
});

it.each([manager + '#statistics', panel])('uses the latest prior tab when the active tab is %s', (url) => {
    expect(getBrainDumpPageUrl([
        { active: false, url: 'https://older.example/', lastAccessed: 5 },
        { active: false, url: site, lastAccessed: 9 },
        { active: true, url, lastAccessed: 10 },
    ], [manager, panel])).toBe(site);
});
