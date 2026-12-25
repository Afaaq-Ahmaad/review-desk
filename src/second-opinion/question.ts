import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Box } from '@/core/extraction';
import type { ImageHeader } from '@/server/image-header';

/**
 * What a model is asked about one value, and what it may answer.
 *
 * It is not told what the readers said. Somebody who has seen the first opinion gives half of a
 * second one, and the person at the screen can compare for themselves.
 */

export const DEFAULT_MODEL = 'claude-opus-5-6';

export interface Question {
  field: string;
  box: Box | null;
  image: { sha256: string; mediaType: ImageHeader['mediaType'] };
}

/** Everything that decides the answer. Two requests with the same key would get the same one. */
export interface ModelRequest {
  key: string;
  model: string;
  effort: 'low';
  system: string;
  text: string;
  image: Question['image'];
}

export const answerSchema = z.object({
  line: z
    .string()
    .nullable()
    .describe('The whole printed line that the value stands on, copied. Null when it is not printed.'),
  value: z
    .string()
    .nullable()
    .describe('The value alone, copied with its separators. Null when it is not printed or not readable.'),
  readable: z.boolean().describe('False when it is printed but cannot be read with certainty.'),
});
export type Answer = z.infer<typeof answerSchema>;

const MEANINGS: Record<string, string> = {
  total: 'the total: the final amount to pay, after tax, service charge and discount',
  subtotal: 'the subtotal: the sum of the items before tax and service charge are added',
  tax: 'the tax: the amount of money, not the percentage',
  service: 'the service charge: the amount of money, not the percentage',
  service_charge: 'the service charge: the amount of money, not the percentage',
  discount: 'the discount on the whole receipt: the amount of money, not the percentage',
  cash: 'the cash paid: the amount the customer handed over',
  change: 'the change: the amount the customer got back',
};

const SYSTEM = `You read one value from a photograph of a receipt, for a person who will compare your answer with the photograph.

Copy the value exactly as it is printed, with its thousands and decimal separators, without the label and without a currency sign. Receipts may be in any language.
Do not work anything out. If the value is not printed on the receipt, the value is null, even when it would follow from other numbers. A printed zero is a value.
If it is printed but you cannot read every digit with certainty, say that it is not readable.`;

export function requestFor(question: Question, model: string = DEFAULT_MODEL): ModelRequest {
  const meaning = MEANINGS[question.field] ?? `the field "${question.field.replace(/_/g, ' ')}"`;
  const text = `Read ${meaning}.${whereToLook(question.box)}`;
  const request = { model, effort: 'low' as const, system: SYSTEM, text, image: question.image };
  const parts = [model, request.effort, SYSTEM, text, question.image.sha256, z.toJSONSchema(answerSchema)];
  const key = createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
  return { key, ...request };
}

/** A hint, and it says so: the box comes from the readers, and they may have looked at the wrong line. */
function whereToLook(box: Box | null): string {
  if (!box) return '';
  const [x, y, width, height] = box;
  const percent = (share: number): string => `${Math.round(share * 100)}%`;
  return (
    ` It may be near ${percent(x + width / 2)} from the left and ${percent(y + height / 2)} from the top,` +
    ' but that place can be wrong.'
  );
}
