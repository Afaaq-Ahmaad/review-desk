import { expect, test } from 'vitest';
import { replay, settleChange, subjectOf } from '@/core/review';
import { APPROVE, move, nextStop } from '@/desk/navigation';
import { event, extraction, field } from '../helpers';

const start = replay(subjectOf(extraction()), []);

test('starts at the first value in doubt, and at approve when nothing is', () => {
  expect(nextStop(start, null)).toBe('total');
  const settled = event(settleChange(start, 'total', '45,500', { how: 'typed' }));
  expect(nextStop(replay(start.subject, [settled]), 'total')).toBe(APPROVE);
});

test('goes on below, and from the top after the last one', () => {
  const disputed = ['tax', 'total', 'cash'].map((name) => field(name, '1', ['1', '2'], 'disputed'));
  const state = replay(subjectOf(extraction({ fields: disputed, line_items: [], checks: [] })), []);
  expect(nextStop(state, 'tax')).toBe('total');
  expect(nextStop(state, 'cash')).toBe('tax');
});

test('with agreed values and a sum that fails, starts at the prices and walks down', () => {
  const state = replay(
    subjectOf(
      extraction({
        fields: [field('subtotal', '45,500', ['45,500'])],
        line_items: [
          { name: 'Tea', qty: '1', price: '18,000' },
          { name: 'Rice', qty: '1', price: '7,500' },
        ],
      }),
    ),
    [],
  );
  expect(nextStop(state, null)).toBe('line_items.0.price');
  expect(nextStop(state, 'line_items.0.price')).toBe('line_items.1.price');
  expect(nextStop(state, 'line_items.1.price')).toBe(APPROVE);
});

test('arrows go through fields, then items, then to approve and back', () => {
  const path = ['subtotal'];
  while (path.at(-1) !== APPROVE) path.push(move(start, path.at(-1) as string, 'down'));
  expect(path).toEqual(['subtotal', 'total', 'line_items.0.price', 'line_items.1.price', APPROVE]);
  const back = [APPROVE as string];
  while (back.at(-1) !== 'subtotal') back.push(move(start, back.at(-1) as string, 'up'));
  expect(back).toEqual([...path].reverse());
  expect(move(start, 'subtotal', 'up')).toBe('subtotal');
  expect(move(start, 'line_items.1.price', 'left')).toBe('line_items.1.qty');
  expect(move(start, 'line_items.1.name', 'left')).toBe('line_items.1.name');
});
