import { expect, test } from 'vitest';
import { reasonsFor, scoreOf } from '@/core/priority';
import { extraction, field } from '../helpers';

const alone = { line_items: [], checks: [], route_reasons: [] };

test('a disputed total comes before a disputed change', () => {
  const total = extraction({ ...alone, fields: [field('total', '1', ['1', '1', '2'], 'disputed')] });
  const change = extraction({ ...alone, fields: [field('change', '1', ['1', '1', '2'], 'disputed')] });
  expect(scoreOf(total)).toBeGreaterThan(scoreOf(change));
});

test('three different values come before two against one', () => {
  const split = extraction({ ...alone, fields: [field('total', '1', ['1', '2', '3'], 'disputed')] });
  const majority = extraction({ ...alone, fields: [field('total', '1', ['1', '1', '3'], 'disputed')] });
  expect(scoreOf(split)).toBeGreaterThan(scoreOf(majority));
});

test('a failed check raises the score', () => {
  const without = extraction({ checks: [], line_items: [], fields: [field('total', '46,500', ['46,500'])] });
  expect(scoreOf(without)).toBe(0);
  expect(scoreOf(extraction())).toBe(9.67);
});

test('reasons say in words why a person is needed, most important first', () => {
  expect(reasonsFor(extraction()).map((reason) => `${reason.label}: ${reason.words}`)).toEqual([
    'Total: 2 of 3 readers agree',
    'Failed check: Subtotal is 45,500, but the total says 46,500. They are 1,000 apart.',
  ]);
});

test('votes that differ only in how they are printed count as agreement', () => {
  const only = extraction({ ...alone, fields: [field('total', '45,500', ['45,500', '45.500', '46'], 'disputed')] });
  expect(reasonsFor(only)[0]?.words).toBe('2 of 3 readers agree');
});

test('a reason we cannot derive ourselves is shown as the producer wrote it', () => {
  const only = extraction({ ...alone, route_reasons: ['image is very dark'] });
  expect(reasonsFor(only)).toContainEqual({
    kind: 'producer',
    about: 'image is very dark',
    label: 'Readers',
    words: 'image is very dark',
  });
});
