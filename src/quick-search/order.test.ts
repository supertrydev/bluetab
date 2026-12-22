import { EMPTY_ORDER, learnChoice, ORDER_LIMIT, type SearchOrder } from './order';

it('keeps frequency, recency and the latest choice for a normalized query', () => {
  let value = learnChoice(EMPTY_ORDER, 'first', '\u0130zmir', 100);
  value = learnChoice(value, 'first', '\u0130ZM\u0130R', 200);
  value = learnChoice(value, 'second', 'izmir', 300);
  expect(value.rows).toEqual([{ key: 'second', count: 1, last: 300 }, { key: 'first', count: 2, last: 200 }]);
  expect(value.queries).toEqual([{ text: 'izmir', key: 'second' }]);
});

it('bounds rows and query keys independently', () => {
  let order: SearchOrder = EMPTY_ORDER;
  for (let i = 0; i < ORDER_LIMIT + 10; i++) order = learnChoice(order, 'item-' + i, 'Query ' + i, i);
  expect(order.rows).toHaveLength(ORDER_LIMIT);
  expect(order.queries).toHaveLength(ORDER_LIMIT);
  expect(order.rows[0]?.key).toBe('item-209');
});
