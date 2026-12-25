import type { Correction } from '@/core/corrections';
import type { Sql } from './database';

interface Row extends Omit<Correction, 'corrected_at'> {
  corrected_at: Date;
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
