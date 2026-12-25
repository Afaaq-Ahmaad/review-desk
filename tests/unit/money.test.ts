import { describe, expect, test } from 'vitest';
import { formatUnits, normaliseNumber, toUnits } from '@/core/money';

describe('normaliseNumber', () => {
  test.each([
    ['45,500', '45500'],
    ['45.500', '45500'],
    ['45.500,00', '45500'],
    ['45,500.00', '45500'],
    ['Rp 45.500', '45500'],
    ['Rp. 1.234.567', '1234567'],
    ['1,234.50', '1234.5'],
    ['12,50', '12.5'],
    ['12.5', '12.5'],
    ['0.500', '0.5'],
    ['-5,000', '-5000'],
    ['(5,000)', '-5000'],
    ['5,000-', '-5000'],
    ['2x', '2'],
    ['007', '7'],
    ['0', '0'],
    ['€ 9', '9'],
  ])('%s is %s', (printed, expected) => {
    expect(normaliseNumber(printed)).toBe(expected);
  });

  test.each([[null], [''], ['abc'], ['-'], ['.,']])('%s has no number in it', (printed) => {
    expect(normaliseNumber(printed)).toBeNull();
  });
});

test('prices with cents add up without drift', () => {
  const prices = ['0.10', '0.20', '0.30'].map((price) => toUnits(normaliseNumber(price)) ?? 0);
  expect(formatUnits(prices.reduce((a, b) => a + b))).toBe('0.60');
});

test.each([
  ['45500', '45,500'],
  ['1234567', '1,234,567'],
  ['12.5', '12.50'],
  ['-9500', '-9,500'],
  ['0', '0'],
])('formatUnits writes %s as %s', (normalised, expected) => {
  expect(formatUnits(toUnits(normalised) ?? NaN)).toBe(expected);
});
