import type { Extraction } from '@/core/extraction';
import { extractionSchema } from '@/core/extraction';
import type { ReviewChange, ReviewEvent } from '@/core/review';

/** A receipt with one disputed total. Items: 18,000 + 27,500 = 45,500. */
export function receipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    doc_id: 'test-0001',
    image: 'images/test-0001.png',
    source: { dataset: 'drawn', split: 'test', license: 'MIT' },
    fields: [
      field('subtotal', '45,500', ['45,500', '45,500', '45,500']),
      field('total', '46,500', ['46,500', '45,500', '46,500'], 'disputed'),
    ],
    line_items: [
      { name: 'Iced Tea', qty: '1', price: '18,000' },
      { name: 'Fried Rice', qty: '1', price: '27,500' },
    ],
    checks: [
      { id: 'items_sum_to_subtotal', ok: true, detail: '45,500 against 45,500' },
      { id: 'subtotal_tax_service_discount_to_total', ok: false, detail: '45,500 against 46,500' },
    ],
    route: 'human',
    route_reasons: ['total: 2 of 3 readers agree'],
    run: { id: 'run-1', started_at: '2026-12-25T12:00:00Z', cost_usd: 0.0004 },
    ...overrides,
  };
}

export function field(
  name: string,
  value: string | null,
  votes: (string | null)[],
  status: 'agreed' | 'disputed' | 'missing' = 'agreed',
): Record<string, unknown> {
  const readers = ['ocr_rules', 'ocr_text', 'vision'];
  const digits = (text: string | null): string | null => text?.replace(/[^\d]/g, '') ?? null;
  return {
    name,
    value,
    normalised: digits(value),
    status,
    votes: votes.map((vote, index) => ({
      reader: readers[index],
      value: vote,
      normalised: digits(vote),
    })),
    box: [0.6, 0.8, 0.2, 0.03],
  };
}

export function extraction(overrides: Record<string, unknown> = {}): Extraction {
  return extractionSchema.parse(receipt(overrides));
}

let counter = 0;

export function event(change: ReviewChange, by = 'reviewer-1'): ReviewEvent {
  counter += 1;
  return {
    ...change,
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    at: new Date(Date.UTC(2026, 11, 25, 12, 0, counter)).toISOString(),
    by,
  } as ReviewEvent;
}

/** localStorage, without a browser. */
export function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
    key: (index) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
}
