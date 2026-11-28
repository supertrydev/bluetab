import { LOCAL_SITE, siteKey, siteName } from './stats-sites';

it.each([
  ['t.co', 'X'], ['www.x.com', 'X'], ['mobile.twitter.com', 'X'],
  ['youtu.be', 'YouTube'], ['m.youtube.com', 'YouTube'],
  ['docs.google.com', 'Google Docs'], ['sheets.google.com', 'Google Sheets'],
  ['slides.google.com', 'Google Slides'], ['drive.google.com', 'Google Drive'],
  ['mail.google.com', 'Gmail'], ['meet.google.com', 'Google Meet'],
  ['calendar.google.com', 'Google Calendar'], ['maps.google.com', 'Google Maps'],
  ['web.whatsapp.com', 'WhatsApp'], ['chat.openai.com', 'ChatGPT'],
  ['chatgpt.com', 'ChatGPT'], ['claude.ai', 'Claude'], ['gemini.google.com', 'Gemini'],
])('uses the product name for %s', (host, name) => {
  expect(siteName(siteKey('https://' + host)!)).toBe(name);
});

it.each(['https://localhost:8080', 'http://127.1', 'https://[::1]:80', 'file:///some/path'])('groups %s as Local', url => {
  expect(siteKey(url)).toBe(LOCAL_SITE);
});

it.each(['chrome://newtab', 'chrome-extension://id/page', 'moz-extension://id/page', 'about:blank',
  'edge://settings', 'brave://newtab', 'opera://extensions', 'vivaldi://settings',
  'view-source:https://example.com', 'devtools://example', 'data:text/plain,a',
  'blob:https://example.com/id', 'javascript:void(0)'])('excludes %s from site statistics', url => {
  expect(siteKey(url)).toBeUndefined();
});

it('groups registrable sites and preserves GitHub Pages publishers', () => {
  expect(siteKey('https://amp.news.example.co.uk')).toBe('example.co.uk');
  expect(siteKey('https://news.example.com.tr')).toBe('example.com.tr');
  expect(siteKey('https://news.example.com.br')).toBe('example.com.br');
  expect(siteKey('https://news.example.co.id')).toBe('example.co.id');
  expect(siteKey('https://www.project.github.io')).toBe('project.github.io');
  expect(siteKey('https://twitter.com')).toBe(siteKey('https://t.co'));
});

it('uses title segments solely for site spelling', () => {
  expect(siteName('github.com', 'Issues — GitHub')).toBe('GitHub');
  expect(siteName('google.com', "tailwind - Google’da Ara")).toBe('Google');
});
