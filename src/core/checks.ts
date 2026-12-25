import type { Field } from './fields';
import { formatUnits, normaliseNumber, toUnits } from './money';

/**
 * The arithmetic a receipt has to satisfy, in words a person can act on.
 *
 * The same functions run on the server and in the browser, so the sentence under the fields
 * changes with every keystroke. Checks with an id we do not know keep the producer's own text.
 */

export interface CheckResult {
  id: string;
  /** Null when a value that the check needs is not there. */
  ok: boolean | null;
  words: string;
  /** Keys of the fields the check reads. */
  fields: string[];
  /** False when the words come from the producer and cannot follow what the person types. */
  live: boolean;
}

export interface ReportedCheck {
  id: string;
  ok: boolean | null;
  detail: string;
}

export type Values = ReadonlyMap<string, string | null>;

type Evaluate = (values: Values, fields: readonly Field[]) => Omit<CheckResult, 'id' | 'live'>;

const CHECKS: Record<string, Evaluate> = {
  items_sum_to_subtotal: (values, fields) => itemsAgainst('subtotal', values, fields),
  items_sum_to_total: (values, fields) =>
    amount(values, 'subtotal') === null
      ? itemsAgainst('total', values, fields)
      : {
          ok: null,
          words: 'Items are compared with the subtotal, because there is one.',
          fields: ['subtotal', 'total'],
        },
  subtotal_tax_service_discount_to_total: subtotalToTotal,
  cash_minus_total_is_change: cashAndChange,
};

export const LIVE_CHECK_IDS: readonly string[] = Object.keys(CHECKS);

/**
 * Every check that says something about this document: the ones the producer reported, plus the
 * known ones that can be worked out now because a person has filled in a missing value.
 */
export function runChecks(
  reported: readonly ReportedCheck[],
  values: Values,
  fields: readonly Field[],
): CheckResult[] {
  const reportedIds = new Set(reported.map((check) => check.id));
  const results = reported.map<CheckResult>((check) => {
    const evaluate = CHECKS[check.id];
    if (evaluate) return { id: check.id, live: true, ...evaluate(values, fields) };
    const words = `${sentence(check.id)}${check.detail ? `: ${check.detail}` : ''}`;
    return { id: check.id, live: false, ok: check.ok, words, fields: [] };
  });
  for (const [id, evaluate] of Object.entries(CHECKS)) {
    if (reportedIds.has(id)) continue;
    const result = evaluate(values, fields);
    if (result.ok !== null) results.push({ id, live: true, ...result });
  }
  return results;
}

function amount(values: Values, key: string): number | null {
  return toUnits(normaliseNumber(values.get(key) ?? null));
}

function itemsAgainst(
  target: 'subtotal' | 'total',
  values: Values,
  fields: readonly Field[],
): Omit<CheckResult, 'id' | 'live'> {
  const rows = new Set<number>();
  for (const field of fields) if (field.row !== null) rows.add(field.row);

  const priceKeys = fields.filter((field) => field.part === 'price').map((field) => field.key);
  const used = [target, ...priceKeys];
  const unpriced = [...rows].filter((row) => {
    const parts = fields.filter((field) => field.row === row);
    const isEmpty = parts.every((field) => (values.get(field.key) ?? null) === null);
    return !isEmpty && amount(values, `line_items.${row}.price`) === null;
  });

  const stated = amount(values, target);
  if (stated === null) {
    return { ok: null, words: `Items cannot be compared: there is no ${target}.`, fields: used };
  }
  if (priceKeys.length === 0) {
    return { ok: null, words: `There are no items to add up to the ${target}.`, fields: used };
  }
  const sum = priceKeys.reduce((all, key) => all + (amount(values, key) ?? 0), 0);
  if (sum === stated) {
    return { ok: true, words: `Items add up to the ${target}, ${formatUnits(stated)}.`, fields: used };
  }
  const missing =
    unpriced.length > 0 ? ` Item ${unpriced.map((row) => row + 1).join(' and ')} has no price.` : '';
  return {
    ok: false,
    words: `Items add up to ${formatUnits(sum)}, but the ${target} says ${formatUnits(stated)}. ${apart(sum, stated)}${missing}`,
    fields: used,
  };
}

function subtotalToTotal(values: Values): Omit<CheckResult, 'id' | 'live'> {
  const used = ['subtotal', 'tax', 'service', 'discount', 'total'];
  const subtotal = amount(values, 'subtotal');
  const total = amount(values, 'total');
  if (subtotal === null || total === null) {
    const absent = [subtotal === null && 'subtotal', total === null && 'total'].filter(Boolean);
    return {
      ok: null,
      words: `The total cannot be worked out: there is no ${absent.join(' and no ')}.`,
      fields: used,
    };
  }
  const tax = amount(values, 'tax') ?? 0;
  const service = amount(values, 'service') ?? 0;
  const discount = Math.abs(amount(values, 'discount') ?? 0);

  const expected = subtotal + tax + service - discount;
  // Many receipts print a subtotal with the tax already in it, and the tax again below it.
  const expectedWithTaxInside = subtotal + service - discount;
  const taxIsInside = tax !== 0 && expected !== total && expectedWithTaxInside === total;

  const added = [
    tax && !taxIsInside ? 'tax' : null,
    service ? 'service charge' : null,
    discount ? 'discount' : null,
  ].filter((part) => part !== null);
  const parts = listOf(['Subtotal', ...added]);
  const inside = taxIsInside ? ' The tax is already in the subtotal.' : '';

  if (expected === total || taxIsInside) {
    const words = added.length
      ? `${parts} make the total, ${formatUnits(total)}.`
      : `Subtotal and total are the same, ${formatUnits(total)}.`;
    return { ok: true, words: words + inside, fields: used };
  }
  const verb = added.length ? 'make' : 'is';
  return {
    ok: false,
    words: `${parts} ${verb} ${formatUnits(expected)}, but the total says ${formatUnits(total)}. ${apart(expected, total)}`,
    fields: used,
  };
}

function cashAndChange(values: Values): Omit<CheckResult, 'id' | 'live'> {
  const used = ['cash', 'total', 'change'];
  const cash = amount(values, 'cash');
  const total = amount(values, 'total');
  const change = amount(values, 'change');
  if (cash === null || total === null || change === null) {
    const absent = [
      cash === null && 'cash paid',
      total === null && 'total',
      change === null && 'change',
    ].filter(Boolean);
    return {
      ok: null,
      words: `The change cannot be checked: there is no ${absent.join(' and no ')}.`,
      fields: used,
    };
  }
  const expected = cash - total;
  if (expected === change) {
    return { ok: true, words: `Cash minus total is the change, ${formatUnits(change)}.`, fields: used };
  }
  return {
    ok: false,
    words: `Cash minus total is ${formatUnits(expected)}, but the change says ${formatUnits(change)}. ${apart(expected, change)}`,
    fields: used,
  };
}

function apart(a: number, b: number): string {
  return `They are ${formatUnits(Math.abs(a - b))} apart.`;
}

function listOf(parts: string[]): string {
  if (parts.length < 2) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

function sentence(id: string): string {
  const words = id.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
