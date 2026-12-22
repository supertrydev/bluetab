/** @jest-environment jsdom */
import { createList, type Option } from './list';

it('moves across both columns with one active option and mirrors horizontal keys', () => {
  document.body.innerHTML = '<input><div id="results" role="listbox"></div>';
  const input = document.querySelector('input')!;
  const list = createList(input);
  const option = (primary: string): Option => {
    const node = document.createElement('div');
    node.scrollIntoView = jest.fn();
    return { primary, node, run: jest.fn() };
  };
  const side = option('side');
  list.group(list.side, [side], 'filters');
  list.group(list.results, [option('first'), option('last')]);
  const changed = jest.fn();
  list.finish(true, changed);
  expect(list.current.primary).toBe('first');
  list.move('ArrowUp');
  expect(list.current).toBe(side);
  list.move('ArrowRight');
  list.move('ArrowDown');
  expect(list.current.primary).toBe('last');
  document.documentElement.dir = 'rtl';
  list.move('ArrowRight');
  expect(changed).toHaveBeenLastCalledWith(side);
  expect(document.querySelectorAll('[aria-selected=true]')).toHaveLength(1);
  expect(input.getAttribute('aria-activedescendant')).toBe(side.node.id);
  side.node.click();
  expect(side.run).not.toHaveBeenCalled();
  list.clear(true);
  list.finish(false, changed);
  expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  expect(input.getAttribute('aria-expanded')).toBe('false');
});
