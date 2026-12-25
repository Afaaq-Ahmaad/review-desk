import { z } from 'zod';

/**
 * The input format, extraction v1. receipt-quorum owns its meaning; a copy of the description is in
 * docs/extraction-v1.md. Keys this version does not know are kept, so a newer producer still works.
 */

const EPSILON = 1e-6;

const printed = z.string().max(500, 'is longer than 500 characters').nullable();

const boxSchema = z
  .array(z.number(), { error: 'must be four numbers (x, y, w, h) from 0 to 1, or null' })
  .length(4, 'must be four numbers (x, y, w, h) from 0 to 1, or null')
  .superRefine((box, context) => {
    const [x = 0, y = 0, w = 0, h = 0] = box;
    if ([x, y, w, h].some((value) => value < -EPSILON || value > 1 + EPSILON)) {
      context.addIssue({
        code: 'custom',
        message: `has a value outside 0 to 1: [${box.join(', ')}]. Are these pixels?`,
      });
      return;
    }
    if (w <= 0 || h <= 0) {
      context.addIssue({ code: 'custom', message: 'has no width or no height' });
    }
    if (x + w > 1 + EPSILON) {
      context.addIssue({ code: 'custom', message: `ends outside the image: x + w is ${round(x + w)}` });
    }
    if (y + h > 1 + EPSILON) {
      context.addIssue({ code: 'custom', message: `ends outside the image: y + h is ${round(y + h)}` });
    }
  })
  .transform((box) => box as [number, number, number, number]);

const voteSchema = z.looseObject({
  reader: z.string().min(1, 'is empty').max(80),
  value: printed,
  normalised: printed.optional().transform((value) => value ?? null),
});

const fieldSchema = z
  .looseObject({
    name: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,63}$/i, 'may use letters, digits and _ only')
      .refine((name) => name !== 'line_items', 'is reserved for the line items'),
    value: printed,
    normalised: printed.optional().transform((value) => value ?? null),
    status: z.enum(['agreed', 'disputed', 'missing'], {
      error: 'must be agreed, disputed or missing',
    }),
    votes: z.array(voteSchema).max(12),
    box: boxSchema.nullable().optional().transform((value) => value ?? null),
  })
  .superRefine((field, context) => {
    const readers = field.votes.map((vote) => vote.reader);
    const repeated = readers.find((reader, index) => readers.indexOf(reader) !== index);
    if (repeated !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['votes'],
        message: `has two votes from the reader "${repeated}"`,
      });
    }
    if (field.status === 'missing' && field.value !== null && field.value.trim() !== '') {
      context.addIssue({
        code: 'custom',
        path: ['status'],
        message: `is "missing", but the field has the value "${field.value}"`,
      });
    }
  });

const lineItemSchema = z.looseObject({
  name: printed.optional().transform((value) => value ?? null),
  qty: printed.optional().transform((value) => value ?? null),
  price: printed.optional().transform((value) => value ?? null),
});

const checkSchema = z.looseObject({
  id: z.string().min(1, 'is empty').max(120),
  ok: z.boolean().nullable(),
  detail: z.string().max(1000).nullable().optional().transform((value) => value ?? ''),
});

export const extractionSchema = z
  .looseObject({
    schema_version: z.literal(1, { error: 'must be 1; this version of review-desk reads extraction v1' }),
    doc_id: z
      .string()
      .regex(
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/,
        'may use letters, digits, dot, dash and underscore only, up to 120 characters',
      ),
    image: z
      .string()
      .min(1, 'is empty')
      .refine(
        (path) => !path.startsWith('/') && !/^[a-z]+:/i.test(path) && !path.split(/[\\/]/).includes('..'),
        'must be a relative path inside the import folder',
      )
      .refine((path) => /\.(png|jpe?g|webp)$/i.test(path), 'must be a .png, .jpg or .webp file'),
    source: z.looseObject({
      dataset: z.string().optional(),
      split: z.string().optional(),
      license: z.string().optional(),
    }),
    fields: z.array(fieldSchema).min(1, 'is empty: there is nothing to review').max(200),
    line_items: z.array(lineItemSchema).max(500),
    checks: z.array(checkSchema).max(100),
    route: z.enum(['auto', 'human'], { error: 'must be auto or human' }),
    route_reasons: z.array(z.string().max(500)).max(100),
    run: z.looseObject({
      id: z.string().min(1, 'is empty').max(120),
      started_at: z.iso.datetime({ offset: true, error: 'must be a time such as 2026-12-25T12:00:00Z' }),
      cost_usd: z.number().nonnegative().nullable().optional(),
    }),
  })
  .superRefine((document, context) => {
    const names = document.fields.map((field) => field.name);
    names.forEach((name, index) => {
      if (names.indexOf(name) !== index) {
        context.addIssue({
          code: 'custom',
          path: ['fields', index, 'name'],
          message: `repeats the field "${name}"`,
        });
      }
    });
  });

export type Extraction = z.infer<typeof extractionSchema>;
export type ExtractionField = Extraction['fields'][number];
export type Vote = { reader: string; value: string | null; normalised: string | null };
export type Box = [number, number, number, number];

export type ParsedExtraction =
  | { ok: true; extraction: Extraction }
  | { ok: false; problems: string[] };

/** Reads one JSON text. Every problem is reported at once, each with the place it is in. */
export function parseExtraction(json: string): ParsedExtraction {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (error) {
    return { ok: false, problems: [`is not valid JSON: ${(error as Error).message}`] };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, problems: ['must be one JSON object per file'] };
  }
  const result = extractionSchema.safeParse(raw, { reportInput: true });
  if (result.success) return { ok: true, extraction: result.data };
  return { ok: false, problems: result.error.issues.map(describeIssue) };
}

function describeIssue(issue: z.core.$ZodIssue): string {
  const place = formatPath(issue.path);
  const isAbsent = issue.code === 'invalid_type' && issue.input === undefined;
  if (isAbsent) return `${place} is not there`;
  if (issue.code === 'invalid_type' && issue.message.startsWith('Invalid input')) {
    return `${place} must be ${withArticle(issue.expected)}`;
  }
  return `${place} ${issue.message}`;
}

function withArticle(type: string): string {
  return /^[aeio]/.test(type) ? `an ${type}` : `a ${type}`;
}

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((text, part) => {
    if (typeof part === 'number') return `${text}[${part}]`;
    return text ? `${text}.${String(part)}` : String(part);
  }, '');
}

function round(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}
