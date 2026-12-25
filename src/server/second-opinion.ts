import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Extraction } from '@/core/extraction';
import { emptyToNull, fieldsOf, type Field } from '@/core/fields';
import { AnthropicAsker } from '@/second-opinion/anthropic';
import { NoOpinion, type Asker } from '@/second-opinion/asker';
import { DEFAULT_MODEL, requestFor, type Question } from '@/second-opinion/question';
import { readRecordings, RecordedAsker } from '@/second-opinion/recorded';
import type { Database, Sql } from './database';
import type { ImageHeader } from './image-header';
import { traceStep } from './tracing';

/** The name it gets beside the readers on the corrections page. */
export const SECOND_OPINION = 'second opinion';

/** What a model said about one value. It is shown, and never filled in by itself. */
export interface Opinion {
  field: string;
  model: string;
  source: Asker['source'];
  value: string | null;
  /** The printed line it was read from. */
  line: string | null;
  readable: boolean;
  by: string;
  at: string;
}

/**
 * Who answers. A key in the environment is the key of the person who runs this server. Without
 * one the button is not there, except in the demo, which plays back recorded answers.
 */
export function askerFromEnvironment(environment: NodeJS.ProcessEnv = process.env): Asker | null {
  const model = environment['REVIEW_DESK_MODEL'] || DEFAULT_MODEL;
  const recordings = environment['REVIEW_DESK_RECORDED_OPINIONS'];
  if (recordings && existsSync(recordings)) return new RecordedAsker(readRecordings(recordings));
  if (environment['ANTHROPIC_API_KEY'] || environment['ANTHROPIC_AUTH_TOKEN']) return new AnthropicAsker(model);
  return null;
}

let shared: Asker | null | undefined;
export function currentAsker(): Asker | null {
  if (shared === undefined) shared = askerFromEnvironment();
  return shared;
}

type Image = Question['image'];

/** Only the named fields. Items carry no votes, so there is nothing to settle about them. */
export function askableFields(asker: Asker | null, fields: readonly Field[], image: Image): string[] {
  if (!asker) return [];
  return fields
    .filter((field) => field.row === null)
    .filter((field) => asker.canAnswer(requestFor({ field: field.key, box: field.box, image }, asker.model)))
    .map((field) => field.key);
}

export type AskResult = { ok: true; opinion: Opinion } | { ok: false; words: string };

/**
 * Asks about one field of a document that this person holds. The same question is not paid for
 * twice: an answer that is already in the record is given again.
 */
export async function askSecondOpinion(
  database: Database,
  asker: Asker | null,
  who: { reviewer: string; docId: string; token: string },
  fieldKey: string,
): Promise<AskResult> {
  if (!asker) return { ok: false, words: 'Nobody has set a key for the second opinion.' };
  const [row] = await database.query<{
    extraction: Extraction;
    sha256: string;
    media_type: ImageHeader['mediaType'];
    bytes: Uint8Array;
  }>(
    `select extraction, sha256, media_type, bytes
     from documents join images on sha256 = image_sha256
     where doc_id = $1 and state = 'waiting' and claimed_by = $2 and claim_token = $3::uuid`,
    [who.docId, who.reviewer, who.token],
  );
  if (!row) return { ok: false, words: `You do not have ${who.docId} open any more.` };
  const field = fieldsOf(row.extraction).find((one) => one.key === fieldKey && one.row === null);
  if (!field) return { ok: false, words: `There is no field "${fieldKey}" to ask about.` };

  const image = { sha256: row.sha256, mediaType: row.media_type };
  const request = requestFor({ field: field.key, box: field.box, image }, asker.model);
  const [known] = await loadOpinions(database, who.docId, request.key);
  if (known) return { ok: true, opinion: known };

  try {
    // The SDK makes a span for its request, and that one becomes a child of this one.
    const step = { 'review.by': who.reviewer, 'review.field': field.key, 'gen_ai.request.model': asker.model };
    const { answer, ...cost } = await traceStep(database, who.docId, 'second opinion', step, () =>
      asker.ask(request, row.bytes),
    );
    const opinion: Opinion = {
      field: field.key,
      model: asker.model,
      source: asker.source,
      value: emptyToNull(answer.value),
      line: emptyToNull(answer.line),
      readable: answer.readable,
      by: who.reviewer,
      at: new Date().toISOString(),
    };
    const { by, at, field: about, ...said } = opinion;
    await database.query(
      `insert into events (id, doc_id, type, field, detail, made_by, made_at)
       values ($1, $2, 'second_opinion', $3, $4::jsonb, $5, $6)`,
      [randomUUID(), who.docId, about, JSON.stringify({ ...said, ...cost, key: request.key }), by, at],
    );
    return { ok: true, opinion };
  } catch (error) {
    if (error instanceof NoOpinion) return { ok: false, words: error.message };
    throw error;
  }
}

/** The newest answer for each field, or only the one to a particular request. */
export async function loadOpinions(sql: Sql, docId: string, key?: string): Promise<Opinion[]> {
  const rows = await sql.query<{
    field: string;
    detail: Omit<Opinion, 'field' | 'by' | 'at'>;
    by: string;
    at: Date;
  }>(
    `select distinct on (field) field, detail, made_by as by, made_at as at
     from events
     where doc_id = $1 and type = 'second_opinion' and ($2::text is null or detail->>'key' = $2)
     order by field, seq desc`,
    [docId, key ?? null],
  );
  return rows.map(({ field, detail: { model, source, value, line, readable }, by, at }) => ({
    field,
    model,
    source,
    value,
    line,
    readable,
    by,
    at: at.toISOString(),
  }));
}
