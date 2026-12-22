import { BRAIN_DUMP_MERGE_SEPARATOR, brainDumpLine, splitBrainDumpText } from './brain-dump-text';

it('separates thoughts merged on the same page', () => {
  expect(splitBrainDumpText(`one${BRAIN_DUMP_MERGE_SEPARATOR}two\nlines${BRAIN_DUMP_MERGE_SEPARATOR}three`)).toEqual(['one', 'two\nlines', 'three']);
  expect(splitBrainDumpText('one\n---\ntwo\r\n---\r\nthree')).toEqual(['one', 'two', 'three']);
});

it('leaves other dashes and notes made of dashes alone', () => {
  expect(splitBrainDumpText('a --- b\n---- c')).toEqual(['a --- b\n---- c']);
  expect(splitBrainDumpText('---')).toEqual(['---']);
});

it('shows a merged note on one line without the dashes', () => {
  expect(brainDumpLine(`buy  milk${BRAIN_DUMP_MERGE_SEPARATOR}and\neggs`)).toBe('buy milk \u00b7 and eggs');
});
