import { calculate } from './calculator';

it.each([
  ['1250*1,2', 1500], ['1250*1.2', 1500], ['(3+4)/2', 3.5], ['200 + 18%', 236],
  ['15% of 80', 12], ['200 - 18%', 164], ['3 + 4 * -2', -5], ['3-2-1', 0], ['١٢ × ٢٫٥', 30],
])('evaluates %s', (expression, expected) => {
  expect(calculate(expression)).toEqual(expected);
});

it.each([
  ['1.250 * 2', ',', 2500], ['1.250,5 + 1', ',', 1251.5], ['1.5 * 2', ',', 3], ['0.125 * 2', ',', 0.25],
  ['1,250 * 2', '.', 2500], ['1,250.5 + 1', '.', 1251.5], ['1.250 * 2', '.', 2.5],
] as const)('reads the thousands separator of %s with a decimal %s', (expression, decimal, expected) => {
  expect(calculate(expression, decimal)).toBe(expected);
});

it.each([
  '2026-12-19', '12/19/2026', '192.168.1.1', '192.168.100.100/24', '1-800-123', '+44 2000 123456', '555-1234', 'v2.3.0',
  '200.00', '2.3.0', '1 / 0', '2 ** 3', '2026-12-19T12:34:56Z', 'eur 20', '()', 'alert(1)',
])('does not calculate %s', expression => {
  expect(calculate(expression)).toBeUndefined();
});
