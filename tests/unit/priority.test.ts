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
    'Total: 46,500 from 2 readers, 45,500 from 1',
    'Failed check: Subtotal is 45,500, but the total says 46,500. They are 1,000 apart.',
  ]);
});

test('votes that differ only in how they are printed count as agreement', () => {
  const only = extraction({ ...alone, fields: [field('total', '45,500', ['45,500', '45.500', '46'], 'disputed')] });
  expect(reasonsFor(only)[0]?.words).toBe('45,500 from 2 readers, 46 from 1');
});

test('a disagreement names every value, so that the queue can be judged without opening anything', () => {
  const words = (...votes: (string | null)[]) =>
    reasonsFor(extraction({ ...alone, fields: [field('total', votes[0] ?? null, votes, 'disputed')] }))[0]?.words;
  expect(words('22.75', '22.25', '27.25')).toBe('22.75, 22.25 or 27.25');
  expect(words('22.75', null)).toBe('22.75 or nothing');
  expect(words('9.00', null, null)).toBe('nothing from 2 readers, 9.00 from 1');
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
