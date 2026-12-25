import type { Box, Extraction, Vote } from './extraction';
import { normaliseNumber } from './money';

export type FieldKind = 'money' | 'quantity' | 'text';
export type ItemPart = 'name' | 'qty' | 'price';
export const ITEM_PARTS: readonly ItemPart[] = ['name', 'qty', 'price'];

/** One value a person can settle: a named field, or one part of one line item. */
export interface Field {
  /** "total", or "line_items.0.price". This is the name corrections are exported under. */
  key: string;
  label: string;
  kind: FieldKind;
  /** The value the readers settled on, exactly as printed. Null when nobody found one. */
  read: string | null;
  /**
   * "absent" is not in the format: every reader says that it is not printed. Most receipts have no
   * discount and no service charge, and asking a person about each of them would be a waste.
   */
  status: 'agreed' | 'disputed' | 'missing' | 'absent';
  votes: Vote[];
  box: Box | null;
  row: number | null;
  part: ItemPart | null;
}

const LABELS: Record<string, string> = {
  total: 'Total',
  subtotal: 'Subtotal',
  tax: 'Tax',
  service: 'Service charge',
  service_charge: 'Service charge',
  discount: 'Discount',
  cash: 'Cash paid',
  change: 'Change',
  card: 'Card paid',
  item_count: 'Number of items',
  date: 'Date',
  merchant: 'Shop',
};

const TEXT_FIELDS = new Set(['date', 'time', 'merchant', 'shop', 'address', 'payment_method', 'currency']);
const QUANTITY_FIELDS = new Set(['item_count', 'quantity', 'qty', 'menu_count']);

export function labelFor(key: string): string {
  const item = parseItemKey(key);
  if (item) {
    const part = item.part === 'name' ? 'name' : item.part === 'qty' ? 'quantity' : 'price';
    return `Item ${item.row + 1} ${part}`;
  }
  const known = LABELS[key];
  if (known) return known;
  const words = key.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function itemKey(row: number, part: ItemPart): string {
  return `line_items.${row}.${part}`;
}

export function parseItemKey(key: string): { row: number; part: ItemPart } | null {
  const match = /^line_items\.(\d+)\.(name|qty|price)$/.exec(key);
  if (!match) return null;
  return { row: Number(match[1]), part: match[2] as ItemPart };
}

/** A person has to look at it. */
export function isInDoubt(field: Field): boolean {
  return field.status === 'disputed' || field.status === 'missing';
}

/**
 * All settleable values of a document: the named fields with the absent ones last, then the line
 * items row by row.
 */
export function fieldsOf(extraction: Extraction): Field[] {
  const named = extraction.fields.map<Field>((field) => ({
    key: field.name,
    label: labelFor(field.name),
    kind: kindOf(field.name, field.votes),
    read: emptyToNull(field.value),
    status: isAbsent(field, extraction.route_reasons) ? 'absent' : field.status,
    votes: field.votes.map(({ reader, value, normalised }) => ({
      reader,
      value: emptyToNull(value),
      normalised,
    })),
    box: field.box,
    row: null,
    part: null,
  }));
  const items = extraction.line_items.flatMap((item, row) =>
    ITEM_PARTS.map((part) => itemField(row, part, emptyToNull(item[part]))),
  );
  const isLast = (field: Field): boolean => field.status === 'absent';
  return [...named.filter((field) => !isLast(field)), ...named.filter(isLast), ...items];
}

/** A receipt without a total is never fine, and neither is a field the producer asks about. */
function isAbsent(field: Extraction['fields'][number], routeReasons: readonly string[]): boolean {
  if (field.status !== 'missing' || field.name === 'total' || field.votes.length === 0) return false;
  if (routeReasons.some((reason) => reason.startsWith(`${field.name}:`))) return false;
  return field.votes.every(({ value, normalised }) => emptyToNull(value) === null || normalised === null);
}

export function itemField(row: number, part: ItemPart, read: string | null): Field {
  const key = itemKey(row, part);
  return {
    key,
    label: labelFor(key),
    kind: part === 'price' ? 'money' : part === 'qty' ? 'quantity' : 'text',
    read,
    status: 'agreed',
    votes: [],
    box: null,
    row,
    part,
  };
}

function kindOf(name: string, votes: readonly Vote[]): FieldKind {
  if (TEXT_FIELDS.has(name)) return 'text';
  if (QUANTITY_FIELDS.has(name)) return 'quantity';
  if (name in LABELS) return 'money';
  const readings = votes.filter((vote) => vote.value !== null);
  const allNumbers =
    readings.length > 0 && readings.every((vote) => /^-?\d+(\.\d+)?$/.test(vote.normalised ?? ''));
  return allNumbers ? 'money' : 'text';
}

/** Two printed values mean the same: 45,500 and 45.500 do, 45,500 and 46,500 do not. */
export function sameMeaning(kind: FieldKind, a: string | null, b: string | null): boolean {
  return meaningOf(kind, a) === meaningOf(kind, b);
}

export function meaningOf(kind: FieldKind, value: string | null): string | null {
  if (value === null) return null;
  if (kind === 'text') return value.trim().replace(/\s+/g, ' ').toLowerCase();
  return normaliseNumber(value) ?? value.trim().toLowerCase();
}

/** Why a typed value cannot be saved, in plain words, or null when it can. */
export function problemWith(kind: FieldKind, value: string | null): string | null {
  if (value === null) return null;
  if (value.length > 500) return 'This is longer than 500 characters.';
  if (kind === 'text') return null;
  if (normaliseNumber(value) !== null) return null;
  return kind === 'money'
    ? 'An amount needs at least one digit, for example 45,500.'
    : 'A quantity needs at least one digit, for example 2.';
}

export function emptyToNull(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}
