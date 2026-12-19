import { defaultQuickLinks, isQuickTemplate, quickLinkAddress, splitQuickLinkQuery } from './quick-links';

it('encodes the query as data and falls back to the site without a query', () => {
  const [link, wiki] = defaultQuickLinks('pt-BR');
  expect(quickLinkAddress(wiki, 'gato')).toBe('https://pt.wikipedia.org/w/index.php?search=gato');
  expect(quickLinkAddress(link, 'cat & dog#?')).toBe('https://www.youtube.com/results?search_query=cat%20%26%20dog%23%3F');
  expect(quickLinkAddress(link, '')).toBe('https://www.youtube.com');
  expect(quickLinkAddress({ ...link, enabled: false }, 'cat')).toBeUndefined();
  expect(splitQuickLinkQuery('YT   a  b')).toEqual({ keyword: 'yt', query: 'a  b' });
});

it.each(['javascript:{query}', 'https://{query}.example/', 'https://example.test/?q=', 'https://x.test/{query}/{other}'])(
  'rejects template %s', template => expect(isQuickTemplate(template)).toBe(false));
