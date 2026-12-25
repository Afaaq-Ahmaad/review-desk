import type { ItemPart } from '@/core/fields';
import { checksOf, openFields, type ReviewState } from '@/core/review';

/** Where the person is: on a value, or on the approve button. */
export type Cursor = string | typeof APPROVE;
export const APPROVE = 'approve';

/**
 * Where to go after a decision: to the next value that needs one, below first and then from the
 * top. When nothing is open but a sum still fails, stay with the values of that sum. Otherwise
 * the document is ready.
 */
export function nextStop(state: ReviewState, from: string | null): Cursor {
  const keys = state.fields.map((field) => field.key);
  const open = openFields(state).map((field) => field.key);
  if (open.length > 0) {
    const position = from === null ? -1 : keys.indexOf(from);
    return open.find((key) => keys.indexOf(key) > position) ?? (open[0] as string);
  }

  const failing = checksOf(state).filter((check) => check.ok === false && check.live);
  const suspects = failing.flatMap((check) => check.fields.filter((key) => keys.includes(key)));
  if (from === null) {
    // Item prices are read once and never voted on, so a sum that fails starts there.
    return suspects.find((key) => key.startsWith('line_items.')) ?? suspects[0] ?? APPROVE;
  }
  const isItem = from.startsWith('line_items.');
  if (isItem && suspects.includes(from)) return move(state, from, 'down');
  return APPROVE;
}

/** Arrow keys. Named fields are one column; items are a table with three. */
export function move(
  state: ReviewState,
  from: Cursor,
  direction: 'up' | 'down' | 'left' | 'right',
): Cursor {
  const named = state.fields.filter((field) => field.row === null).map((field) => field.key);
  const rows = [
    ...new Set(state.fields.flatMap((field) => (field.row === null ? [] : [field.row]))),
  ];
  const parts: ItemPart[] = ['name', 'qty', 'price'];
  const cell = (row: number, part: ItemPart): string => `line_items.${row}.${part}`;

  if (from === APPROVE) {
    if (direction !== 'up') return APPROVE;
    const lastRow = rows.at(-1);
    return lastRow === undefined ? (named.at(-1) ?? APPROVE) : cell(lastRow, 'price');
  }

  const field = state.fields.find((candidate) => candidate.key === from);
  if (!field) return named[0] ?? APPROVE;

  if (field.row === null || field.part === null) {
    const index = named.indexOf(field.key);
    if (direction === 'up') return named[Math.max(0, index - 1)] ?? APPROVE;
    if (direction !== 'down') return from;
    const firstRow = rows[0];
    return named[index + 1] ?? (firstRow === undefined ? APPROVE : cell(firstRow, 'price'));
  }

  const row = rows.indexOf(field.row);
  const column = parts.indexOf(field.part);
  switch (direction) {
    case 'left':
      return cell(field.row, parts[Math.max(0, column - 1)] as ItemPart);
    case 'right':
      return cell(field.row, parts[Math.min(parts.length - 1, column + 1)] as ItemPart);
    case 'up': {
      const above = rows[row - 1];
      return above === undefined ? (named.at(-1) ?? from) : cell(above, field.part);
    }
    case 'down': {
      const below = rows[row + 1];
      return below === undefined ? APPROVE : cell(below, field.part);
    }
  }
}
