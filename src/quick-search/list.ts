import type { SearchRow } from './protocol';
import { element } from './rows';

export interface Option {
  node: HTMLElement;
  primary: string;
  run: () => void;
  row?: SearchRow;
  preview?: () => void;
}

export function createList(input: HTMLInputElement) {
  let onSelection: (option?: Option) => void;
  const list = document.querySelector<HTMLElement>('#results')!;
  const side = element('side');
  const results = element('matches');
  list.append(side, results);
  let options: Option[] = [];
  let active = -1;
  let split = 0;

  function select(position: number, scroll = false) {
    options[active]?.node.setAttribute('aria-selected', 'false');
    active = position;
    const option = options[active];
    if (option) {
      option.node.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', option.node.id);
      option.preview?.();
      if (scroll) option.node.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
    onSelection(option);
  }

  function group(column: HTMLElement, items: Option[], title?: string) {
    if (!items.length) return;
    const section = element('section');
    if (title) {
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', title);
      section.append(element('head', title));
    }
    for (const item of items) {
      const slot = options.length;
      options.push(item);
      item.node.id = 'option-' + slot;
      item.node.setAttribute('role', 'option');
      item.node.setAttribute('aria-selected', 'false');
      item.node.addEventListener('pointerdown', event => event.preventDefault());
      item.node.addEventListener('click', event => {
        if (!event.isTrusted || !document.hasFocus()) return;
        select(slot);
        item.run();
      });
      section.append(item.node);
    }
    column.append(section);
    if (column === side) split = options.length;
  }

  return {
    side, results, group,
    get current() { return options[active]; },
    get length() { return options.length; },
    clear(reset: boolean) {
      options = [];
      split = 0;
      side.replaceChildren();
      results.replaceChildren();
      if (reset) list.scrollTop = side.scrollTop = results.scrollTop = 0;
    },
    finish(startOnResults: boolean, selected: typeof onSelection, previous?: number) {
      onSelection = selected;
      list.setAttribute('role', options.length ? 'listbox' : 'group');
      list.hidden = !side.childElementCount && !results.childElementCount;
      input.setAttribute('aria-expanded', String(!!options.length));
      const saved = previous === undefined ? -1 : options.findIndex(item => item.row?.index === previous);
      select(saved >= 0 ? saved : startOnResults && split < options.length ? split : options.length ? 0 : -1);
    },
    restore(index: number | undefined) {
      const slot = options.findIndex(item => item.row && item.row.index === index);
      if (slot >= 0) select(slot, true);
    },
    move(key: string) {
      if (!options.length) return;
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        if (split && split < options.length) {
          const toSide = (key === 'ArrowLeft') !== (document.documentElement.dir === 'rtl');
          if (toSide !== (active < split)) select(toSide ? 0 : split, true);
        }
        return;
      }
      select(key === 'Home' ? 0 : key === 'End' ? options.length - 1
        : Math.max(0, Math.min(options.length - 1, active + (key === 'ArrowDown' ? 1 : -1))), true);
    },
  };
}
