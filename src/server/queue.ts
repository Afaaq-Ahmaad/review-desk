import type { Reason } from '@/core/priority';
import { LEASE_SECONDS } from './documents';
import type { Sql } from './database';

export interface QueueRow {
  docId: string;
  imageUrl: string;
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
  imageUrl: string;
  approvedBy: string;
  approvedAt: string;
  corrected: number;
  confirmed: number;
}

export interface PassedRow {
  docId: string;
  imageUrl: string;
  runId: string;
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
  const waiting = await sql.query<Omit<QueueRow, 'imageUrl'> & { sha: string }>(
    `select documents.doc_id as "docId", image_sha256 as sha, score, reasons,
       extract(epoch from now() - imported_at)::float8 as "waitingSeconds",
       case when claim_expires_at >= now() then claimed_by end as "heldBy",
       (select made_by from events
        where events.doc_id = documents.doc_id and type = 'settle'
        order by seq desc limit 1) as "startedBy"
     from documents where state = 'waiting'
     order by score desc, imported_at, documents.doc_id limit ${PAGE}`,
  );
  const finished = await sql.query<
    Omit<FinishedRow, 'imageUrl' | 'approvedAt'> & { sha: string; at: Date }
  >(
    `select documents.doc_id as "docId", image_sha256 as sha, approved_by as "approvedBy",
       approved_at as at,
       count(*) filter (where action = 'corrected')::int as corrected,
       count(*) filter (where action = 'confirmed')::int as confirmed
     from documents left join corrections
       on corrections.doc_id = documents.doc_id and withdrawn_at is null
     where state = 'approved'
     group by documents.doc_id order by approved_at desc, documents.doc_id limit ${PAGE}`,
  );
  const passed = await sql.query<Omit<PassedRow, 'imageUrl'> & { sha: string }>(
    `select doc_id as "docId", image_sha256 as sha, run_id as "runId"
     from documents where state = 'passed' order by imported_at desc, doc_id limit ${PAGE}`,
  );
  const counts = await sql.query<{ state: string; count: number }>(
    'select state, count(*)::int as count from documents group by state',
  );
  const countOf = (state: string): number => counts.find((row) => row.state === state)?.count ?? 0;
  const imageUrl = (sha: string): string => `/api/images/${sha}`;

  return {
    waiting: waiting.map(({ sha, ...row }) => ({ ...row, imageUrl: imageUrl(sha) })),
    waitingCount: countOf('waiting'),
    finished: finished.map(({ sha, at, ...row }) => ({
      ...row,
      imageUrl: imageUrl(sha),
      approvedAt: at.toISOString(),
    })),
    finishedCount: countOf('approved'),
    passed: passed.map(({ sha, ...row }) => ({ ...row, imageUrl: imageUrl(sha) })),
    passedCount: countOf('passed'),
    leaseMinutes: Math.round(LEASE_SECONDS / 60),
  };
}
