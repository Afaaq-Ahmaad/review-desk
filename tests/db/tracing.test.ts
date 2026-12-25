import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Database } from '@/server/database';
import { claimNext, saveEvents } from '@/server/documents';
import { exportCorrections } from '@/server/export';
import { readHistory } from '@/server/history';
import { startTracing, type StoredSpan } from '@/server/tracing';
import { event } from '../helpers';
import { freshDatabase, importReceipts } from './support';

const folder = mkdtempSync(path.join(tmpdir(), 'review-desk-traces-'));
const file = path.join(folder, 'traces.jsonl');
let db: Database;
let drop: () => Promise<void>;
let stopTracing: () => Promise<void>;

beforeAll(async () => {
  process.env['REVIEW_DESK_TRACE_FILE'] = file;
  stopTracing = startTracing();
  ({ db, drop } = await freshDatabase('pglite'));
});
afterAll(async () => {
  await stopTracing();
  await drop();
  rmSync(folder, { recursive: true });
});

const spans = (): StoredSpan[] =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as StoredSpan);

test('one trace follows a document from the import to the export', async () => {
  await importReceipts(db, { doc_id: 'first' }, { doc_id: 'second' });
  const held = await claimNext(db, 'ann');
  if (!held) throw new Error('The queue is empty.');
  const { document, claim } = held;
  await saveEvents(db, 'ann', document.docId, claim.token, [
    event({ type: 'settle', field: 'total', before: '46,500', after: '45,500', via: { how: 'typed' } }),
    event({ type: 'approve', failedChecks: [] }),
  ]);
  await exportCorrections(db);

  const own = spans().filter((span) => span.attributes['document.id'] === document.docId);
  expect(own.map((span) => span.name)).toEqual([
    'import document',
    'open document',
    'approve document',
    'export corrections',
  ]);
  const [root, ...steps] = own;
  expect(root?.parentId).toBeNull();
  expect(new Set(own.map((span) => span.traceId)).size).toBe(1);
  expect(new Set(steps.map((span) => span.parentId))).toEqual(new Set([root?.spanId]));
  expect(steps[1]?.attributes).toMatchObject({ 'review.by': 'ann', 'review.changes': ['settle', 'approve'] });
  expect(steps[2]?.attributes).toMatchObject({ 'export.lines': 1 });

  // The history page shows the id to search for.
  expect((await readHistory(db, document.docId))?.traceId).toBe(root?.traceId);
  const others = spans().filter((span) => span.attributes['document.id'] !== document.docId);
  expect(others.map((span) => span.traceId)).not.toContain(root?.traceId);
});

test('a step that fails is marked, and still fails', async () => {
  const { claim, document } = (await claimNext(db, 'ann'))!;
  const broken = { ...event({ type: 'approve', failedChecks: [] }), id: 'not a uuid' };
  await saveEvents(db, 'ann', document.docId, claim.token, [
    { ...event({ type: 'settle', field: 'total', before: null, after: '45,500', via: { how: 'typed' } }), id: randomUUID() },
  ]);
  await expect(saveEvents(db, 'ann', document.docId, claim.token, [broken])).rejects.toThrow();
  expect(spans().at(-1)).toMatchObject({ name: 'approve document', isError: true });
});
