import type { Box } from '@/core/extraction';
import type { Reason } from '@/core/priority';
import { LEASE_SECONDS } from './documents';
import type { Sql } from './database';

/** A piece of a picture: where it is, and how large the whole picture is. */
export interface Glimpse {
  url: string;
  width: number;
  height: number;
  box: Box | null;
}

export interface QueueRow {
  docId: string;
  /** The value that is most in doubt, as it looks on the document. */
  glimpse: Glimpse;
  score: number;
  reasons: Reason[];
  waitingSeconds: number;
  /** Who has it open now, if anybody. */
  heldBy: string | null;
  /** Changes that were saved and are still there, from somebody who did not finish. */
  startedBy: string | null;
}

export interface FinishedRow {
  docId: string;
  approvedBy: string;
  approvedAt: string;
  corrected: number;
  confirmed: number;
}

export interface PassedRow {
  docId: string;
  runId: string;
  /** Fields the readers did not agree on. The producer let the document through all the same. */
  differing: string[];
}

export interface QueueView {
  waiting: QueueRow[];
  waitingCount: number;
  finished: FinishedRow[];
  finishedCount: number;
  passed: PassedRow[];
  passedCount: number;
  leaseMinutes: number;
}

const PAGE = 100;

export async function readQueue(sql: Sql): Promise<QueueView> {
  const waiting = await sql.query<
    Omit<QueueRow, 'glimpse'> & { sha: string; width: number; height: number; box: Box | null }
  >(
    `select documents.doc_id as "docId", image_sha256 as sha, width, height, score, reasons,
       (select field->'box' from jsonb_array_elements(extraction->'fields') as field
        where field->>'name' = reasons->0->>'about' and jsonb_typeof(field->'box') = 'array') as box,
       extract(epoch from now() - imported_at)::float8 as "waitingSeconds",
       case when claim_expires_at >= now() then claimed_by end as "heldBy",
       (select made_by from events
        where events.doc_id = documents.doc_id and type = 'settle'
        order by seq desc limit 1) as "startedBy"
     from documents join images on sha256 = image_sha256
     where state = 'waiting'
     order by score desc, imported_at, documents.doc_id limit ${PAGE}`,
  );
  const finished = await sql.query<Omit<FinishedRow, 'approvedAt'> & { at: Date }>(
    `select documents.doc_id as "docId", approved_by as "approvedBy", approved_at as at,
       count(*) filter (where action = 'corrected')::int as corrected,
       count(*) filter (where action = 'confirmed')::int as confirmed
     from documents left join corrections
       on corrections.doc_id = documents.doc_id and withdrawn_at is null
     where state = 'approved'
     group by documents.doc_id order by approved_at desc, documents.doc_id limit ${PAGE}`,
  );
  const passed = await sql.query<PassedRow>(
    `select doc_id as "docId", run_id as "runId",
       (select coalesce(jsonb_agg(field->>'name'), '[]') from jsonb_array_elements(extraction->'fields') as field
        where field->>'status' = 'disputed') as differing
     from documents where state = 'passed' order by imported_at desc, doc_id limit ${PAGE}`,
  );
  const counts = await sql.query<{ state: string; count: number }>(
    'select state, count(*)::int as count from documents group by state',
  );
  const countOf = (state: string): number => counts.find((row) => row.state === state)?.count ?? 0;

  return {
    waiting: waiting.map(({ sha, width, height, box, ...row }) => ({
      ...row,
      glimpse: { url: `/api/images/${sha}`, width, height, box },
    })),
    waitingCount: countOf('waiting'),
    finished: finished.map(({ at, ...row }) => ({ ...row, approvedAt: at.toISOString() })),
    finishedCount: countOf('approved'),
    passed,
    passedCount: countOf('passed'),
    leaseMinutes: Math.round(LEASE_SECONDS / 60),
  };
}
