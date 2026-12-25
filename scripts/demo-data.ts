/**
 * Fills an empty database for the demo and for the browser tests: the sample receipts, and a
 * made-up history, so that the corrections page has something to show.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Field } from '../src/core/fields';
import {
  openFields,
  replay,
  settleChange,
  type ReviewChange,
  type ReviewEvent,
  type Via,
} from '../src/core/review';
import type { Database } from '../src/server/database';
import { rememberReviewer, saveEvents, viewDocument } from '../src/server/documents';
import { filesUnder, importFiles, type ImportLine } from '../src/server/import';

const DAY = 24 * 60 * 60 * 1000;
const HISTORY_DAYS = 14;
const REVIEWERS = ['sample-ann', 'sample-ben'];

export type Truth = Record<string, Record<string, string | null>>;

/** The right values of the sample documents: as drawn, or as labelled in CORD. */
export async function readTruth(): Promise<Truth> {
  const truth = JSON.parse(await readFile('samples/drawn/truth.json', 'utf8')) as Truth;
  for (const line of (await readFile('samples/cord/truth.jsonl', 'utf8')).trim().split('\n')) {
    const { doc_id, fields } = JSON.parse(line) as { doc_id: string; fields: Truth[string] };
    truth[doc_id] = fields;
  }
  return truth;
}

export async function addQueue(database: Database): Promise<ImportLine[]> {
  const report: ImportLine[] = [];
  for (const folder of ['samples/cord', 'samples/drawn/queue']) report.push(...(await importFiles(database, await filesUnder(folder))));
  return report;
}

/** Reviews that nobody did: a script settles every open field with the value that was drawn. */
export async function addHistory(database: Database, now = new Date()): Promise<void> {
  const truth = await readTruth();
  const start = now.getTime() - HISTORY_DAYS * DAY;
  const files = await filesUnder('samples/drawn/history');
  const report = await importFiles(database, files, new Date(start));
  const ids = report.map((line) => line.docId).filter((id) => id !== null);

  for (const [index, docId] of ids.entries()) {
    const reviewer = REVIEWERS[index % REVIEWERS.length] as string;
    const document = await viewDocument(database, docId);
    if (!document) throw new Error(`The sample ${docId} was not imported.`);
    const { subject } = document;
    const token = await holdQuietly(database, reviewer, docId);

    let time = start + ((index + 0.4) * (HISTORY_DAYS - 0.5) * DAY) / ids.length;
    const events: ReviewEvent[] = [];
    const make = (change: ReviewChange): void => {
      time += 3000;
      const base = { id: randomUUID(), at: new Date(time).toISOString(), by: reviewer };
      events.push({ ...change, ...base } as ReviewEvent);
    };
    for (const field of openFields(replay(subject, []))) {
      const right = truth[docId]?.[field.key] ?? null;
      make(settleChange(replay(subject, events), field.key, right, howToGet(field, right)));
    }
    make({ type: 'approve', failedChecks: [] });
    const saved = await saveEvents(database, reviewer, docId, token, events);
    if (!saved.ok || saved.refused.length > 0) {
      throw new Error(`The sample review of ${docId} was refused: ${JSON.stringify(saved)}`);
    }
  }
}

/** A claim without the line "opened just now", which would be out of order in a made-up past. */
async function holdQuietly(database: Database, reviewer: string, docId: string): Promise<string> {
  const token = randomUUID();
  await rememberReviewer(database, reviewer);
  await database.query(
    `update documents set claimed_by = $1, claim_token = $2, claim_expires_at = now() where doc_id = $3`,
    [reviewer, token, docId],
  );
  return token;
}

/** What a person would press: Enter if the value is right, a digit if a reader has it, or type. */
export function howToGet(field: Field, right: string | null): Via {
  if (field.read === right) return { how: 'accepted' };
  const reader = field.votes.find((vote) => vote.value === right)?.reader;
  if (reader) return { how: 'reader', reader };
  return right === null ? { how: 'absent' } : { how: 'typed' };
}
