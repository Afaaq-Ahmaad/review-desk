import type { Correction } from '@/core/corrections';
import type { Sql } from './database';
import { noteStep } from './tracing';

interface Row extends Omit<Correction, 'corrected_at'> {
  corrected_at: Date;
}

/** Reads what is exported, and notes in the trace of every document in it that it went out. */
export async function exportCorrections(sql: Sql, since?: string): Promise<Correction[]> {
  const startedAt = Date.now();
  const corrections = await readCorrections(sql, since);
  const lines = new Map<string, number>();
  for (const { doc_id } of corrections) lines.set(doc_id, (lines.get(doc_id) ?? 0) + 1);
  for (const [docId, count] of lines) {
    await noteStep(sql, docId, 'export corrections', startedAt, { 'export.lines': count });
  }
  return corrections;
}

/** All corrections that are in force, oldest first, in the form of the export format. */
export async function readCorrections(sql: Sql, since?: string): Promise<Correction[]> {
  const rows = await sql.query<Row>(
    `select doc_id, field, before_value as before, after_value as after, action, reason,
       corrected_at, corrected_by
     from corrections
     where withdrawn_at is null and ($1::timestamptz is null or corrected_at >= $1::timestamptz)
     order by corrected_at, doc_id, field`,
    [since ?? null],
  );
  return rows.map((row) => ({ ...row, corrected_at: row.corrected_at.toISOString() }));
}
