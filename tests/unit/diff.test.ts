import { expect, test } from 'vitest';
import { markDifferences } from '@/core/diff';

function marked(text: string, other: string): string {
  return markDifferences(text, other)
    .map((run) => (run.differs ? `[${run.text}]` : run.text))
    .join('');
}

test.each([
  ['46,500', '45,500', '4[6],500'],
  ['27.25', '22.75', '2[7].[2]5'],
  ['45,500', '45,500', '45,500'],
  ['45.500', '45,500', '45[.]500'],
  ['145,500', '45,500', '[1]45,500'],
  ['45,50', '45,500', '45,50'],
  ['Iced Tea', '', '[Iced Tea]'],
])('%s against %s', (text, other, expected) => {
  expect(marked(text, other)).toBe(expected);
});
