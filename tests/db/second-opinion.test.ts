import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Database } from '@/server/database';
import { claimDocument, claimNext, saveEvents, viewDocument } from '@/server/documents';
import { readInsights } from '@/server/insights';
import { askSecondOpinion } from '@/server/second-opinion';
import { NoOpinion, type Asker } from '@/second-opinion/asker';
import type { Answer } from '@/second-opinion/question';
import { event } from '../helpers';
import { freshDatabase, importReceipts } from './support';

/** Says what it is told to say, and counts how often it was asked. */
class FakeAsker implements Asker {
  readonly model = 'a-model';
  readonly source = 'live';
  asked = 0;
  constructor(public answer: Answer | Error) {}
  canAnswer = () => true;
  ask = async () => {
    this.asked += 1;
    if (this.answer instanceof Error) throw this.answer;
    return { answer: this.answer, inputTokens: 1, outputTokens: 1, milliseconds: 1 };
  };
}

const right: Answer = { line: 'TOTAL 45,500', value: '45,500', readable: true };

describe.each(['postgres', 'pglite'] as const)('a second opinion on %s', (kind) => {
  let db: Database;
  let drop: () => Promise<void>;
  let who: { reviewer: string; docId: string; token: string };

  beforeEach(async () => {
    ({ db, drop } = await freshDatabase(kind));
    await importReceipts(db, {});
    const held = await claimNext(db, 'ann');
    who = { reviewer: 'ann', docId: 'test-0001', token: held?.claim.token ?? '' };
  });
  afterEach(() => drop());

  test('goes into the record, changes no value, and is not paid for twice', async () => {
    const asker = new FakeAsker(right);
    const first = await askSecondOpinion(db, asker, who, 'total');
    expect(first).toMatchObject({ ok: true, opinion: { field: 'total', value: '45,500', by: 'ann' } });
    expect(await askSecondOpinion(db, asker, who, 'total')).toEqual(first);
    expect(asker.asked).toBe(1);

    const document = await viewDocument(db, who.docId);
    expect(document?.opinions).toHaveLength(1);
    expect(document?.events).toEqual([]);
  });

  test('is only for the person who has the document open', async () => {
    const asker = new FakeAsker(right);
    const stranger = { ...who, reviewer: 'ben' };
    expect(await claimDocument(db, 'ben', who.docId)).toMatchObject({ ok: false });
    expect(await askSecondOpinion(db, asker, stranger, 'total')).toMatchObject({ ok: false });
    expect(await askSecondOpinion(db, asker, who, 'line_items.0.price')).toMatchObject({ ok: false });
    expect(await askSecondOpinion(db, null, who, 'total')).toMatchObject({ ok: false });
    expect(asker.asked).toBe(0);
  });

  test('that fails leaves nothing behind', async () => {
    const asker = new FakeAsker(new NoOpinion('a-model could not be reached.'));
    expect(await askSecondOpinion(db, asker, who, 'total')).toEqual({
      ok: false,
      words: 'a-model could not be reached.',
    });
    expect((await viewDocument(db, who.docId))?.opinions).toEqual([]);
  });

  test('is judged like a reader once a person has decided', async () => {
    await askSecondOpinion(db, new FakeAsker({ ...right, value: '46,500' }), who, 'total');
    await saveEvents(db, 'ann', who.docId, who.token, [
      event({ type: 'settle', field: 'total', before: '46,500', after: '45,500', via: { how: 'typed' } }),
      event({ type: 'approve', failedChecks: [] }),
    ]);
    expect((await readInsights(db)).allFields['second opinion']).toEqual({ wrong: 1, of: 1 });
  });
});
