/** @jest-environment jsdom */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { NEW_TAB_SEARCH_HASH } from './identity';
import { applyNewTabLook } from './runtime';

const script = readFileSync(resolve(__dirname, '../scripts/newtab-start.js'), 'utf8');

window.matchMedia = jest.fn(() => ({ matches: true })) as never;

async function open(hash: string) {
  document.body.replaceChildren();
  history.replaceState(null, '', '/src/newtab/app.html' + hash);
  new Function(script)();
  document.body.innerHTML = '<input id="query">';
  await Promise.resolve();
  return document.querySelector('input')!;
}

it('focuses the search box while the page is still loading and removes the marker', async () => {
  const input = await open(NEW_TAB_SEARCH_HASH);
  expect(document.activeElement).toBe(input);
  expect(location.pathname + location.hash).toBe('/src/newtab/app.html');
});

it('leaves the cursor in the address bar on a normal load', async () => {
  const input = await open('');
  expect(document.activeElement).toBe(document.body);
  input.focus();
  expect(document.activeElement).toBe(input);
});

it('starts with the look of the previous new tab', async () => {
  const { classList, dataset } = document.documentElement;
  await open('');
  expect([classList.contains('dark'), dataset.newTabBackground]).toEqual([true, 'pearl']);
  applyNewTabLook('light', 'lagoon');
  classList.add('dark');
  delete dataset.newTabBackground;
  await open('');
  expect([classList.contains('dark'), dataset.newTabBackground]).toEqual([false, 'lagoon']);
  localStorage.setItem('bluetab-new-tab-look', 'broken');
  await open('');
  expect([classList.contains('dark'), dataset.newTabBackground]).toEqual([true, 'pearl']);
});

it('runs before the page bundles', () => {
  const html = readFileSync(resolve(__dirname, 'app.html'), 'utf8');
  expect(html).toMatch(/<script src="\.\.\/scripts\/newtab-start\.js"><\/script>/);
  expect(html.indexOf('newtab-start.js')).toBeLessThan(html.indexOf('type="module"'));
});
