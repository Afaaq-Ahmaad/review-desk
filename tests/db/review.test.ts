import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { replay, settleChange, valueOf, type ReviewChange, type ReviewEvent } from '@/core/review';
import type { Database } from '@/server/database';
import {
  claimDocument,
  claimNext,
  releaseClaim,
  renewClaim,
  reopenDocument,
  saveEvents,
  viewDocument,
  type Claim,
  type DocumentView,
} from '@/server/documents';
import { field } from '../helpers';
import { documentIds, freshDatabase, importReceipts, type Kind } from './support';

/** What one person's browser does: claim, change, send. */
class Desk {
  constructor(
    readonly db: Database,
    readonly reviewer: string,
    public document: DocumentView,
    public claim: Claim,
  ) {}

  static async next(db: Database, reviewer: string, except: string[] = []): Promise<Desk> {
    const result = await claimNext(db, reviewer, except);
    if (!result) throw new Error('The queue is empty.');
    return new Desk(db, reviewer, result.document, result.claim);
  }

  get state() {
    return replay(this.document.subject, this.document.events);
  }

  event(change: ReviewChange): ReviewEvent {
    return {
      ...change,
      id: randomUUID(),
      at: new Date().toISOString(),
      by: this.reviewer,
    } as ReviewEvent;
  }

  async send(...events: ReviewEvent[]) {
    const result = await saveEvents(
      this.db,
      this.reviewer,
      this.document.docId,
      this.claim.token,
      events,
    );
    if (result.ok) this.document = { ...this.document, events: result.events };
    return result;
  }

  settle(key: string, value: string | null) {
    return this.send(this.event(settleChange(this.state, key, value, { how: 'typed' })));
  }

  approve(failedChecks: string[] = []) {
    return this.send(this.event({ type: 'approve', failedChecks }));
  }
}

/** A disputed total and nothing to check it against. */
const onlyTotal = {
  fields: [field('total', '46,500', ['46,500', '45,500', '46,500'], 'disputed')],
  line_items: [],
  checks: [],
};

const inForce = `select field, before_value, after_value, action from corrections
                 where withdrawn_at is null order by field`;

// The demo uses the embedded database, so it has to behave exactly like the real one.
describe.each<Kind>(['postgres', 'pglite'])('on %s', (kind) => {
  let db: Database;
  let drop: () => Promise<void>;

  beforeEach(async () => ({ db, drop } = await freshDatabase(kind)));
  afterEach(() => drop());

  test('the most useful document comes first', async () => {
    await importReceipts(db, { doc_id: 'plain', ...onlyTotal }, { doc_id: 'failed-check' });
    expect((await Desk.next(db, 'ann')).document.docId).toBe('failed-check');
    expect((await Desk.next(db, 'bob')).document.docId).toBe('plain');
    expect(await claimNext(db, 'cat')).toBeNull();
  });

  test('a document that the readers were sure of is not queued', async () => {
    await importReceipts(db, { doc_id: 'sure', route: 'auto' });
    expect(await claimNext(db, 'ann')).toBeNull();
    expect(await claimDocument(db, 'ann', 'sure')).toEqual({ ok: false, why: 'passed' });
  });

  test('says who has a document that is taken', async () => {
    await importReceipts(db, {});
    await Desk.next(db, 'ann');
    expect(await claimDocument(db, 'bob', 'test-0001')).toMatchObject({
      ok: false,
      why: 'held',
      by: 'ann',
    });
  });

  test('a refresh gives the same document back, with the changes in it', async () => {
    await importReceipts(db, ...documentIds(3));
    const ann = await Desk.next(db, 'ann');
    await ann.settle('total', '45,500');

    const again = await Desk.next(db, 'ann');
    expect(again.document.docId).toBe(ann.document.docId);
    expect(again.claim.token).toBe(ann.claim.token);
    expect(valueOf(again.state, 'total')).toBe('45,500');
  });

  test('a claim that ran out goes to the next person, and late writes are refused', async () => {
    await importReceipts(db, {});
    const ann = await Desk.next(db, 'ann');
    await ann.settle('total', '45,500');
    await db.query(`update documents set claim_expires_at = now() - interval '1 second'`);

    const bob = await Desk.next(db, 'bob');
    expect(valueOf(bob.state, 'total')).toBe('45,500');
    expect(await ann.settle('total', '1')).toEqual({ ok: false, why: 'lost', by: 'bob' });
    expect(await renewClaim(db, 'ann', 'test-0001', ann.claim.token)).toBeNull();
  });

  test('a claim that ran out still works while nobody else took the document', async () => {
    await importReceipts(db, {});
    const ann = await Desk.next(db, 'ann');
    await db.query(`update documents set claim_expires_at = now() - interval '1 hour'`);
    expect(await ann.settle('total', '45,500')).toMatchObject({ ok: true, refused: [] });
  });

  test('sending the same changes again changes nothing', async () => {
    await importReceipts(db, {});
    const ann = await Desk.next(db, 'ann');
    const settle = ann.event(settleChange(ann.state, 'total', '45,500', { how: 'typed' }));
    const approve = ann.event({ type: 'approve', failedChecks: [] });

    await ann.send(settle, approve);
    const first = await db.query('select * from events order by seq');
    // The answer got lost, and in the meantime the document is approved.
    expect(await ann.send(settle, approve)).toMatchObject({ ok: true, refused: [] });
    expect(await db.query('select * from events order by seq')).toEqual(first);
    expect(await db.query(inForce)).toHaveLength(1);
  });

  test('a change that the rules refuse does not take the others with it', async () => {
    await importReceipts(db, {});
    const ann = await Desk.next(db, 'ann');
    const bad = ann.event(settleChange(ann.state, 'total', 'abc', { how: 'typed' }));
    const good = ann.event(settleChange(ann.state, 'subtotal', '45,500', { how: 'accepted' }));
    expect(await ann.send(bad, good)).toMatchObject({
      ok: true,
      refused: [{ id: bad.id, words: 'An amount needs at least one digit, for example 45,500.' }],
      events: [{ id: good.id }],
    });
  });

  test('the server decides who, when, and what was there before', async () => {
    await importReceipts(db, {});
    const ann = await Desk.next(db, 'ann');
    const forged = {
      ...ann.event({
        type: 'settle',
        field: 'total',
        before: 'nonsense',
        after: '45,500',
        via: { how: 'typed' },
      }),
      by: 'bob',
      at: '2099-01-01T00:00:00.000Z',
    };
    await ann.send(forged);
    const [row] = await db.query<{ made_by: string; before_value: string; early: boolean }>(
      `select made_by, before_value, made_at <= now() as early from events where type = 'settle'`,
    );
    expect(row).toEqual({ made_by: 'ann', before_value: '46,500', early: true });
  });

  test('undo after approval withdraws the corrections and keeps the record', async () => {
    await importReceipts(db, {});
    const ann = await Desk.next(db, 'ann');
    await ann.settle('total', '45,500');
    await ann.approve();
    expect(await db.query(inForce)).toEqual([
      { field: 'total', before_value: '46,500', after_value: '45,500', action: 'corrected' },
    ]);

    const target = ann.state.approval?.eventId ?? '';
    expect(await ann.send(ann.event({ type: 'reopen', target }))).toMatchObject({ ok: true });
    expect(await db.query(inForce)).toEqual([]);
    expect(await db.query('select 1 from corrections')).toHaveLength(1);

    await ann.settle('total', '46,500');
    await ann.approve(['subtotal_tax_service_discount_to_total']);
    expect(await db.query(inForce)).toEqual([
      { field: 'total', before_value: '46,500', after_value: '46,500', action: 'confirmed' },
    ]);
  });

  test('anybody can undo an old approval from the history', async () => {
    await importReceipts(db, {});
    const ann = await Desk.next(db, 'ann');
    await ann.settle('total', '45,500');
    await ann.approve();

    expect(await reopenDocument(db, 'bob', 'test-0001')).toMatchObject({ ok: true });
    expect(await db.query(inForce)).toEqual([]);
    expect(await ann.settle('total', '1')).toEqual({ ok: false, why: 'lost', by: 'bob' });
  });

  test('a skipped document comes last for the person who skipped it, and first for others', async () => {
    await importReceipts(db, { doc_id: 'hard' }, { doc_id: 'easy', ...onlyTotal });
    const ann = await Desk.next(db, 'ann');
    expect(ann.document.docId).toBe('hard');
    expect(await releaseClaim(db, 'ann', 'hard', ann.claim.token, 'skipped')).toBe(true);

    expect((await Desk.next(db, 'ann')).document.docId).toBe('easy');
    expect((await Desk.next(db, 'bob')).document.docId).toBe('hard');
  });

  test('the history cannot be rewritten', async () => {
    await importReceipts(db, {});
    const refusal = /only ever added/;
    await expect(db.query(`update events set made_by = null`)).rejects.toThrow(refusal);
    await expect(db.query(`delete from events`)).rejects.toThrow(refusal);
  });

  test('the corrections table says the same as a replay of the events', async () => {
    await importReceipts(db, ...documentIds(4));
    for (let index = 0; index < 4; index += 1) {
      const desk = await Desk.next(db, 'ann');
      await desk.settle('total', index % 2 ? '46,500' : '45,500');
      await desk.settle('line_items.0.name', `Tea ${index}`);
      await desk.approve(['subtotal_tax_service_discount_to_total']);
    }
    const stored = await db.query<{ doc_id: string; field: string; after_value: string }>(
      'select doc_id, field, after_value from corrections where withdrawn_at is null',
    );
    expect(stored).toHaveLength(8);
    for (const row of stored) {
      const { events, subject } = (await viewDocument(db, row.doc_id)) as DocumentView;
      expect(valueOf(replay(subject, events), row.field)).toBe(row.after_value);
    }
  });
});
