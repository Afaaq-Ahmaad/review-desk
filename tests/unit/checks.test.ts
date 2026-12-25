import { describe, expect, test } from 'vitest';
import { checksOf, replay, settleChange, subjectOf, type ReviewState } from '@/core/review';
import { event, extraction, field } from '../helpers';

const TOTAL_CHECK = 'subtotal_tax_service_discount_to_total';

function stateOf(overrides: Record<string, unknown> = {}): ReviewState {
  return replay(subjectOf(extraction(overrides)), []);
}

function words(state: ReviewState, id: string, typing?: { field: string; text: string }): string {
  return checksOf(state, typing).find((check) => check.id === id)?.words ?? '';
}

test('a failed check says both numbers and how far apart they are', () => {
  expect(words(stateOf(), TOTAL_CHECK)).toBe(
    'Subtotal is 45,500, but the total says 46,500. They are 1,000 apart.',
  );
});

test('the sentence follows what the person is typing', () => {
  const state = stateOf();
  expect(words(state, TOTAL_CHECK, { field: 'total', text: '45,' })).toBe(
    'Subtotal is 45,500, but the total says 45. They are 45,455 apart.',
  );
  expect(words(state, TOTAL_CHECK, { field: 'total', text: '45,500' })).toBe(
    'Subtotal and total are the same, 45,500.',
  );
  expect(words(state, TOTAL_CHECK, { field: 'total', text: '' })).toBe(
    'The total cannot be worked out: there is no total.',
  );
});

test('a changed item price changes the sum', () => {
  const state = stateOf();
  expect(words(state, 'items_sum_to_subtotal', { field: 'line_items.1.price', text: '7,500' })).toBe(
    'Items add up to 25,500, but the subtotal says 45,500. They are 20,000 apart.',
  );
});

test('an item without a price is named, because that is where to look', () => {
  const state = stateOf({
    line_items: [
      { name: 'Iced Tea', qty: '1', price: '18,000' },
      { name: 'Fried Rice', qty: '1', price: null },
    ],
  });
  expect(words(state, 'items_sum_to_subtotal')).toContain('Item 2 has no price.');
});

describe('subtotal to total', () => {
  const sums = (values: Record<string, string>): string =>
    words(
      stateOf({ fields: Object.entries(values).map(([name, value]) => field(name, value, [value])) }),
      TOTAL_CHECK,
    );

  test('adds tax and service, takes off the discount, whatever its sign', () => {
    const base = { subtotal: '100,000', tax: '10,000', service: '5,000', total: '105,000' };
    const good = 'Subtotal, tax, service charge and discount make the total, 105,000.';
    expect(sums({ ...base, discount: '10,000' })).toBe(good);
    expect(sums({ ...base, discount: '-10,000' })).toBe(good);
  });

  test('accepts a subtotal that already has the tax in it', () => {
    expect(sums({ subtotal: '110,000', tax: '10,000', total: '110,000' })).toBe(
      'Subtotal and total are the same, 110,000. The tax is already in the subtotal.',
    );
  });
});

test('a check becomes possible once a person fills in the missing value', () => {
  const overrides = {
    fields: [
      field('total', '45,500', ['45,500']),
      field('cash', '50,000', ['50,000']),
      field('change', null, [null], 'missing'),
    ],
    checks: [],
  };
  const before = stateOf(overrides);
  expect(checksOf(before).map((check) => check.id)).not.toContain('cash_minus_total_is_change');

  const settle = event(settleChange(before, 'change', '4,500', { how: 'typed' }));
  const after = replay(before.subject, [settle]);
  expect(words(after, 'cash_minus_total_is_change')).toBe(
    'Cash minus total is the change, 4,500.',
  );
});

test('an unknown check keeps the words of the producer', () => {
  const state = stateOf({ checks: [{ id: 'date_is_plausible', ok: false, detail: 'year 2061' }] });
  const check = checksOf(state).find((candidate) => candidate.id === 'date_is_plausible');
  expect(check).toMatchObject({ words: 'Date is plausible: year 2061', ok: false, live: false });
});
