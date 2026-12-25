import { ITEM_PARTS, itemKey, parseItemKey } from './fields';
import type { ReviewState, Settled, Via } from './review';

/** One line of the export. Exactly the keys of the format, in its order. */
export interface Correction {
  doc_id: string;
  field: string;
  before: string | null;
  after: string | null;
  action: 'corrected' | 'confirmed';
  reason: string;
  corrected_at: string;
  corrected_by: string;
}

/**
 * The corrections of an approved document: one line for each field a person changed or confirmed.
 * Fields nobody decided on are left out, because nobody vouched for them.
 */
export function correctionsOf(docId: string, state: ReviewState): Correction[] {
  if (!state.approval) return [];
  const originals = new Map(state.subject.fields.map((field) => [field.key, field.read]));
  const lines: Correction[] = [];

  for (const [key, settled] of state.settled) {
    const item = parseItemKey(key);
    if (item && state.removedRows.has(item.row)) continue;
    lines.push(line(docId, key, originals.get(key) ?? null, settled));
  }
  for (const [row, removal] of state.removedRows) {
    for (const part of ITEM_PARTS) {
      const before = originals.get(itemKey(row, part)) ?? null;
      if (before === null) continue;
      lines.push({
        doc_id: docId,
        field: itemKey(row, part),
        before,
        after: null,
        action: 'corrected',
        reason: 'item is not on the document',
        corrected_at: removal.at,
        corrected_by: removal.by,
      });
    }
  }
  return lines;
}

function line(docId: string, field: string, before: string | null, settled: Settled): Correction {
  return {
    doc_id: docId,
    field,
    before,
    after: settled.value,
    action: settled.action,
    reason: reasonFor(settled.via, settled),
    corrected_at: settled.at,
    corrected_by: settled.by,
  };
}

function reasonFor(via: Via, settled: Settled): string {
  switch (via.how) {
    case 'accepted':
      return settled.value === null ? 'confirmed: not on the document' : 'confirmed as read';
    case 'reader':
      return `took the value of ${via.reader}`;
    case 'typed':
      return 'typed from the image';
    case 'absent':
      return 'not on the document';
    case 'second_opinion':
      return `took the second opinion of ${via.model}`;
  }
}

export function toJsonLines(corrections: readonly Correction[]): string {
  return corrections.map((correction) => `${JSON.stringify(correction)}\n`).join('');
}
