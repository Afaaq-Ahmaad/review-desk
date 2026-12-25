import { z } from 'zod';
import type { ReviewEvent } from './review';

/** What the browser may send. The rules about values are in `refuse`; this is only the shape. */

const id = z.uuid();
const value = z.string().max(500).nullable();

const via = z.discriminatedUnion('how', [
  z.object({ how: z.literal('accepted') }),
  z.object({ how: z.literal('reader'), reader: z.string().max(80) }),
  z.object({ how: z.literal('typed') }),
  z.object({ how: z.literal('absent') }),
  z.object({ how: z.literal('second_opinion'), model: z.string().max(80) }),
]);

const base = { id, at: z.iso.datetime(), by: z.string() };
const row = z.number().int().min(0).max(10_000);

export const eventSchema: z.ZodType<ReviewEvent> = z.discriminatedUnion('type', [
  z.object({
    ...base,
    type: z.literal('settle'),
    field: z.string().max(80),
    before: value,
    after: value,
    via,
  }),
  z.object({ ...base, type: z.literal('add_row'), row }),
  z.object({ ...base, type: z.literal('remove_row'), row }),
  z.object({ ...base, type: z.literal('undo'), target: id }),
  z.object({ ...base, type: z.literal('approve'), failedChecks: z.array(z.string().max(120)).max(100) }),
  z.object({ ...base, type: z.literal('reopen'), target: id }),
]);

export const REVIEWER_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** "Reviewer 1" becomes "reviewer-1". Null when nothing usable is left. */
export function toReviewerId(name: string): string | null {
  const id = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return REVIEWER_PATTERN.test(id) ? id : null;
}
