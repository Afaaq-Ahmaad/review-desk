import { randomUUID } from 'node:crypto';
import type { Span } from '@opentelemetry/api';
import type { Box, Extraction } from '@/core/extraction';
import { correctionsOf } from '@/core/corrections';
import { sameMeaning } from '@/core/fields';
import type { Reason } from '@/core/priority';
import { refuse, replay, subjectOf, type ReviewEvent, type ReviewState, type Subject } from '@/core/review';
import type { Database, Sql } from './database';
import type { ImageHeader } from './image-header';
import { noteStep, traceStep } from './tracing';
import { askableFields, currentAsker, loadOpinions, SECOND_OPINION, type Opinion } from './second-opinion';

/** How long a document stays with a person after their last sign of life. The page renews it. */
export const LEASE_SECONDS = Number(process.env['REVIEW_DESK_LEASE_SECONDS'] ?? 300);

export interface DocumentView {
  docId: string;
  image: { url: string; width: number; height: number };
  source: { dataset?: string | undefined; split?: string | undefined; license?: string | undefined };
  runId: string;
  subject: Subject;
  reasons: Reason[];
  events: ReviewEvent[];
  opinions: Opinion[];
  /** Fields that a model can be asked about. Empty when nobody has set a key. */
  canAsk: string[];
}

export interface Claim {
  token: string;
  expiresAt: string;
}

export type ClaimResult =
  | { ok: true; claim: Claim; document: DocumentView }
  | { ok: false; why: 'unknown' | 'approved' | 'passed' }
  | { ok: false; why: 'held'; by: string; until: string };

interface DocumentRow {
  doc_id: string;
  extraction: Extraction;
  image_sha256: string;
  media_type: ImageHeader['mediaType'];
  width: number;
  height: number;
  run_id: string;
  state: 'waiting' | 'approved' | 'passed';
  reasons: Reason[];
  claimed_by: string | null;
  claim_token: string | null;
  claim_expires_at: Date | null;
}

type LockedRow = Omit<DocumentRow, 'media_type' | 'width' | 'height'>;

interface EventRow {
  id: string;
  type: ReviewEvent['type'];
  field: string | null;
  before_value: string | null;
  after_value: string | null;
  detail: Record<string, unknown>;
  made_by: string;
  made_at: Date;
}

const REVIEW_TYPES = ['settle', 'add_row', 'remove_row', 'undo', 'approve', 'reopen'];

const FREE_FOR = `(claimed_by is null or claim_expires_at < now() or claimed_by = $1)`;

/**
 * Gives `reviewer` the most useful waiting document that nobody else has.
 *
 * `for update skip locked` is what keeps two people apart: when two requests arrive together,
 * the second one steps over the row that the first has locked instead of waiting for it and then
 * getting the same document. Documents this person already holds come first, so a closed tab does
 * not leave work behind. Documents they skipped come last.
 */
export async function claimNext(
  database: Database,
  reviewer: string,
  except: readonly string[] = [],
): Promise<Extract<ClaimResult, { ok: true }> | null> {
  const startedAt = Date.now();
  return database.transaction(async (sql) => {
    await rememberReviewer(sql, reviewer);
    const [next] = await sql.query<{ doc_id: string }>(
      `select doc_id from documents
       where state = 'waiting' and ${FREE_FOR} and doc_id <> all($2::text[])
       order by
         (claimed_by = $1 and claim_expires_at >= now()) is true desc,
         exists (
           select 1 from events
           where events.doc_id = documents.doc_id and type = 'skipped' and made_by = $1
         ),
         score desc, imported_at, doc_id
       limit 1
       for update skip locked`,
      [reviewer, except],
    );
    if (!next) return null;
    return take(sql, reviewer, next.doc_id, startedAt);
  });
}

/** Claims one particular document, for a link, a refresh, or a click in the queue. */
export async function claimDocument(
  database: Database,
  reviewer: string,
  docId: string,
): Promise<ClaimResult> {
  const startedAt = Date.now();
  return database.transaction(async (sql) => {
    await rememberReviewer(sql, reviewer);
    const row = await lockDocument(sql, docId);
    if (!row) return { ok: false, why: 'unknown' };
    if (row.state !== 'waiting') return { ok: false, why: row.state };
    const [held] = await sql.query<{ by: string; until: Date }>(
      `select claimed_by as by, claim_expires_at as until from documents
       where doc_id = $2 and not ${FREE_FOR}`,
      [reviewer, docId],
    );
    if (held) return { ok: false, why: 'held', by: held.by, until: held.until.toISOString() };
    return take(sql, reviewer, docId, startedAt);
  });
}

async function take(
  sql: Sql,
  reviewer: string,
  docId: string,
  startedAt = Date.now(),
): Promise<Extract<ClaimResult, { ok: true }>> {
  // The same person keeps the same token, so a second tab or a refresh does not lock out the first.
  const token = randomUUID();
  const [claim] = await sql.query<{ claim_token: string; claim_expires_at: Date }>(
    `update documents set
       claim_token = case when claimed_by = $1 then claim_token else $3::uuid end,
       claimed_by = $1,
       claim_expires_at = now() + make_interval(secs => $4)
     where doc_id = $2
     returning claim_token, claim_expires_at`,
    [reviewer, docId, token, LEASE_SECONDS],
  );
  if (!claim) throw new Error(`Document ${docId} vanished while it was locked.`);
  const isNew = claim.claim_token === token;
  if (isNew) await note(sql, docId, 'claimed', reviewer);
  const document = await viewDocument(sql, docId);
  if (!document) throw new Error(`Document ${docId} vanished while it was locked.`);
  const about = { 'review.by': reviewer, 'claim.is_new': isNew };
  await noteStep(sql, docId, 'open document', startedAt, about);
  return {
    ok: true,
    claim: { token: claim.claim_token, expiresAt: claim.claim_expires_at.toISOString() },
    document,
  };
}

/** Says "still here". Null when the document has gone to somebody else in the meantime. */
export async function renewClaim(
  sql: Sql,
  reviewer: string,
  docId: string,
  token: string,
): Promise<string | null> {
  const [row] = await sql.query<{ claim_expires_at: Date }>(
    `update documents set claim_expires_at = now() + make_interval(secs => $4)
     where doc_id = $1 and claimed_by = $2 and claim_token = $3::uuid and state = 'waiting'
     returning claim_expires_at`,
    [docId, reviewer, token, LEASE_SECONDS],
  );
  return row ? row.claim_expires_at.toISOString() : null;
}

/** Puts a document back in the queue. A skipped one goes to the end of this person's queue. */
export async function releaseClaim(
  database: Database,
  reviewer: string,
  docId: string,
  token: string,
  why: 'released' | 'skipped',
): Promise<boolean> {
  return database.transaction(async (sql) => {
    const rows = await sql.query(
      `update documents set claimed_by = null, claim_token = null, claim_expires_at = null
       where doc_id = $1 and claimed_by = $2 and claim_token = $3::uuid and state = 'waiting'
       returning doc_id`,
      [docId, reviewer, token],
    );
    if (rows.length === 0) return false;
    await note(sql, docId, why, reviewer);
    return true;
  });
}

export type SaveResult =
  | {
      ok: true;
      events: ReviewEvent[];
      /** Changes that the rules do not allow, with the reason in words. The others were saved. */
      refused: { id: string; words: string }[];
      expiresAt: string | null;
    }
  | { ok: false; why: 'unknown' }
  | { ok: false; why: 'lost'; by: string | null };

/**
 * Stores changes from the browser. Each one has an id made in the browser, so when an answer is
 * lost and the browser sends the same changes again, they are recognised and not applied twice.
 */
export async function saveEvents(
  database: Database,
  reviewer: string,
  docId: string,
  token: string,
  incoming: readonly ReviewEvent[],
): Promise<SaveResult> {
  const types = incoming.map((event) => event.type);
  const about = { 'review.by': reviewer, 'review.changes': types };
  const save = async (sql: Sql, span: Span): Promise<SaveResult> => {
    const row = await lockDocument(sql, docId);
    if (!row) return { ok: false, why: 'unknown' };

    const events = await loadEvents(sql, docId);
    const known = new Set(events.map((event) => event.id));
    const fresh = incoming.filter((event) => !known.has(event.id));
    if (fresh.length > 0 && row.claim_token !== token) {
      return { ok: false, why: 'lost', by: row.claimed_by };
    }

    const subject = subjectOf(row.extraction);
    const refused: { id: string; words: string }[] = [];
    for (const sent of fresh) {
      const state = replay(subject, events);
      const event = withServerFacts(sent, state, reviewer);
      const words = refuse(state, event);
      if (words !== null) {
        refused.push({ id: event.id, words });
        continue;
      }
      await insertEvent(sql, docId, event);
      events.push(event);
      if (event.type === 'approve') await recordApproval(sql, docId, replay(subject, events), event);
      if (event.type === 'reopen') await withdrawApproval(sql, docId, event.target);
    }
    span.setAttribute('review.refused', refused.length);
    const expiresAt = await renewClaim(sql, reviewer, docId, token);
    return { ok: true, events, refused, expiresAt };
  };
  return database.transaction((sql) =>
    traceStep(sql, docId, nameOf(types), about, (span) => save(sql, span)),
  );
}

function nameOf(types: readonly ReviewEvent['type'][]): string {
  if (types.includes('approve')) return 'approve document';
  return types.includes('reopen') ? 'undo approval' : 'save changes';
}

/** Undoes an approval from the history page, by anybody, however long ago it was. */
export async function reopenDocument(
  database: Database,
  reviewer: string,
  docId: string,
): Promise<ClaimResult> {
  return database.transaction(async (sql) => {
    await rememberReviewer(sql, reviewer);
    const row = await lockDocument(sql, docId);
    if (!row) return { ok: false, why: 'unknown' };
    if (row.state === 'approved') {
      const events = await loadEvents(sql, docId);
      const { approval } = replay(subjectOf(row.extraction), events);
      if (!approval) throw new Error(`Document ${docId} is approved without an approval event.`);
      await sql.query(
        `update documents set claimed_by = null, claim_token = null, claim_expires_at = null
         where doc_id = $1`,
        [docId],
      );
      await insertEvent(sql, docId, {
        id: randomUUID(),
        at: new Date().toISOString(),
        by: reviewer,
        type: 'reopen',
        target: approval.eventId,
      });
      await withdrawApproval(sql, docId, approval.eventId);
      return take(sql, reviewer, docId);
    }
    if (row.state === 'passed') {
      await sql.query(`update documents set state = 'waiting' where doc_id = $1`, [docId]);
      return take(sql, reviewer, docId);
    }
    return { ok: false, why: 'held', by: row.claimed_by ?? 'nobody', until: new Date().toISOString() };
  });
}

/**
 * What the browser says is not trusted where the server knows better: who it was, the value
 * before, and a time in the future.
 */
function withServerFacts(event: ReviewEvent, state: ReviewState, reviewer: string): ReviewEvent {
  const now = new Date().toISOString();
  const facts = { by: reviewer, at: event.at < now ? event.at : now };
  if (event.type !== 'settle') return { ...event, ...facts };
  const field = state.fields.find((candidate) => candidate.key === event.field);
  const before = state.settled.has(event.field)
    ? (state.settled.get(event.field)?.value ?? null)
    : (field?.read ?? null);
  return { ...event, ...facts, before };
}

async function recordApproval(
  sql: Sql,
  docId: string,
  state: ReviewState,
  approval: ReviewEvent,
): Promise<void> {
  await sql.query(
    `update documents set state = 'approved', approved_by = $2, approved_at = $3 where doc_id = $1`,
    [docId, approval.by, approval.at],
  );
  const fields = new Map(state.subject.fields.map((field) => [field.key, field]));
  const opinions = await loadOpinions(sql, docId);
  for (const line of correctionsOf(docId, state)) {
    const field = fields.get(line.field);
    const opinion = opinions.find((one) => one.field === line.field && one.readable);
    const said = [
      ...(field?.votes ?? []),
      ...(opinion ? [{ reader: SECOND_OPINION, value: opinion.value }] : []),
    ];
    const verdicts = said.map(({ reader, value }) => ({
      reader,
      value,
      right: field ? sameMeaning(field.kind, value, line.after) : false,
    }));
    await sql.query(
      `insert into corrections
         (approval_id, doc_id, field, before_value, after_value, action, reason, corrected_at, corrected_by, verdicts)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        approval.id,
        docId,
        line.field,
        line.before,
        line.after,
        line.action,
        line.reason,
        line.corrected_at,
        line.corrected_by,
        JSON.stringify(verdicts),
      ],
    );
  }
}

async function withdrawApproval(sql: Sql, docId: string, approvalId: string): Promise<void> {
  await sql.query(
    `update documents set state = 'waiting', approved_by = null, approved_at = null where doc_id = $1`,
    [docId],
  );
  await sql.query(`update corrections set withdrawn_at = now() where approval_id = $1`, [approvalId]);
}

async function lockDocument(sql: Sql, docId: string): Promise<LockedRow | null> {
  const [row] = await sql.query<LockedRow>(
    `select * from documents where doc_id = $1 for update`,
    [docId],
  );
  return row ?? null;
}

export async function viewDocument(sql: Sql, docId: string): Promise<DocumentView | null> {
  const [row] = await sql.query<DocumentRow>(
    `select documents.*, images.media_type, images.width, images.height
     from documents join images on images.sha256 = documents.image_sha256
     where doc_id = $1`,
    [docId],
  );
  if (!row) return null;
  const { dataset, split, license } = row.extraction.source;
  const subject = subjectOf(row.extraction);
  const image = { sha256: row.image_sha256, mediaType: row.media_type };
  return {
    docId: row.doc_id,
    image: { url: `/api/images/${row.image_sha256}`, width: row.width, height: row.height },
    source: { dataset, split, license },
    runId: row.run_id,
    subject,
    reasons: row.reasons,
    events: await loadEvents(sql, docId),
    opinions: await loadOpinions(sql, docId),
    canAsk: askableFields(currentAsker(), subject.fields, image),
  };
}

export async function loadEvents(sql: Sql, docId: string): Promise<ReviewEvent[]> {
  const rows = await sql.query<EventRow>(
    `select id, type, field, before_value, after_value, detail, made_by, made_at
     from events where doc_id = $1 and type = any($2::text[]) order by seq`,
    [docId, REVIEW_TYPES],
  );
  return rows.map(toReviewEvent);
}

function toReviewEvent(row: EventRow): ReviewEvent {
  const base = { id: row.id, at: row.made_at.toISOString(), by: row.made_by, type: row.type };
  if (row.type !== 'settle') return { ...row.detail, ...base } as ReviewEvent;
  return {
    ...row.detail,
    ...base,
    field: row.field,
    before: row.before_value,
    after: row.after_value,
  } as ReviewEvent;
}

async function insertEvent(sql: Sql, docId: string, event: ReviewEvent): Promise<void> {
  const { id, at, by, type, ...rest } = event;
  const isSettle = event.type === 'settle';
  await sql.query(
    `insert into events (id, doc_id, type, field, before_value, after_value, detail, made_by, made_at)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
    [
      id,
      docId,
      type,
      isSettle ? event.field : null,
      isSettle ? event.before : null,
      isSettle ? event.after : null,
      JSON.stringify(isSettle ? { via: event.via } : rest),
      by,
      at,
    ],
  );
}

/** An entry in the history that is not a change to the document. */
export async function note(
  sql: Sql,
  docId: string,
  type: 'imported' | 'claimed' | 'released' | 'skipped' | 'second_opinion',
  by: string | null,
  detail: Record<string, unknown> = {},
  { field = null, at = new Date() }: { field?: string | null; at?: Date } = {},
): Promise<void> {
  await sql.query(
    `insert into events (id, doc_id, type, field, detail, made_by, made_at)
     values ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    [randomUUID(), docId, type, field, JSON.stringify(detail), by, at.toISOString()],
  );
}

export async function rememberReviewer(sql: Sql, reviewer: string): Promise<void> {
  await sql.query('insert into reviewers (id) values ($1) on conflict do nothing', [reviewer]);
}

export type { Box };
