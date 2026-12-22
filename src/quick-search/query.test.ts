import { httpAddress, isFilter, parseQuickQuery, typedAddress } from './query';

it('separates the filter chooser, capture prefix and ordinary search', () => {
  expect(parseQuickQuery(' /HI ')).toEqual({ mode: 'filters', text: 'hi' });
  expect(parseQuickQuery(' + buy milk ')).toEqual({ mode: 'note', text: 'buy milk' });
  expect(parseQuickQuery('+2+3')).toEqual({ mode: 'search', text: '+2+3' });
  expect(parseQuickQuery('/docs', 'bookmarks')).toEqual({ mode: 'search', text: '/docs' });
  expect(isFilter('history')).toBe(true);
  expect(isFilter('__proto__')).toBe(false);
});

it('opens explicit and recognizable HTTP addresses and rejects other schemes', () => {
  expect(typedAddress('github.com/a#b')).toBe('https://github.com/a#b');
  expect(typedAddress('http://localhost:8080')).toBe('http://localhost:8080/');
  expect(typedAddress('192.168.1.1')).toBe('https://192.168.1.1/');
  expect(typedAddress('1.2.3')).toBeUndefined();
  expect(typedAddress('git')).toBeUndefined();
  expect(httpAddress('javascript:void(0)')).toBeUndefined();
  expect(httpAddress('https://user:pass@example.test/')).toBeUndefined();
});
