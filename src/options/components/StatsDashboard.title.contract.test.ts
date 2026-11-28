import * as fs from 'fs';
import * as path from 'path';

const DASHBOARD_FILE = path.resolve(__dirname, './StatsDashboard.tsx');
const dashboardSource = fs.readFileSync(DASHBOARD_FILE, 'utf-8');
const english = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../../i18n/locales/en.json'),
  'utf-8',
));

describe('Stats dashboard site-title contract', () => {
  it('uses the shared site names and measured time in both rankings', () => {
    expect(dashboardSource).toContain('siteNameFromTabs(site, siteTabs)');
    expect(dashboardSource).toContain('sumSites(currentDays)');
    expect(dashboardSource).toContain('nameFor(leading.site)');
    expect(dashboardSource).toContain("t('options.stats.topSites')");
    expect(english.options.stats.cards.mostTime).toBe('Most time on');
    expect(english.options.stats.topSites).toBe('Top Sites');
    expect(dashboardSource).not.toContain('domainCounts');
  });
});
