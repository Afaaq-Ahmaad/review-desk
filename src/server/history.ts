import type { Sql } from './database';
import { traceIdOf } from './tracing';
import { loadEvents, viewDocument, type DocumentView } from './documents';

/** One line of the record: the changes, and who had the document when. */
export interface HistoryEntry {
  id: string;
  type: string;
  by: string | null;
  at: string;
  detail: Record<string, unknown>;
  field: string | null;
  before: string | null;
  after: string | null;
}

export interface History {
  document: DocumentView;
  state: 'waiting' | 'approved' | 'passed';
  heldBy: string | null;
  traceId: string | null;
  entries: HistoryEntry[];
}

export async function readHistory(sql: Sql, docId: string): Promise<History | null> {
  const document = await viewDocument(sql, docId);
  if (!document) return null;
  const [status] = await sql.query<{
    state: History['state'];
    heldBy: string | null;
    trace: string | null;
  }>(
    `select state, trace_context as trace,
       case when state = 'waiting' and claim_expires_at >= now() then claimed_by end as "heldBy"
     from documents where doc_id = $1`,
    [docId],
  );
  const rows = await sql.query<Omit<HistoryEntry, 'at'> & { at: Date }>(
    `select id, type, made_by as by, made_at as at, detail, field,
       before_value as before, after_value as after
     from events where doc_id = $1 order by seq`,
    [docId],
  );
  return {
    document: { ...document, events: await loadEvents(sql, docId) },
    state: status?.state ?? 'waiting',
    heldBy: status?.heldBy ?? null,
    traceId: traceIdOf(status?.trace ?? null),
    entries: rows.map((row) => ({ ...row, at: row.at.toISOString() })),
  };
}
