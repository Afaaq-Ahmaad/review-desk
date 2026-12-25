import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Database } from '@/server/database';
import { claimNext, releaseClaim } from '@/server/documents';
import { documentIds, freshDatabase, importReceipts } from './support';

// These need several connections at the same time, so they only make sense on a real server.
let db: Database;
let drop: () => Promise<void>;

beforeEach(async () => ({ db, drop } = await freshDatabase('postgres')));
afterEach(() => drop());

test('forty people who ask at the same moment get forty different documents', async () => {
  await importReceipts(db, ...documentIds(40));
  const people = Array.from({ length: 40 }, (_, index) => `person-${index}`);
  const claims = await Promise.all(people.map((person) => claimNext(db, person)));
  const documents = claims.map((claim) => claim?.document.docId);
  expect(new Set(documents).size).toBe(40);
  expect(documents).not.toContain(undefined);
});

test('when there are fewer documents than people, some people get nothing', async () => {
  await importReceipts(db, ...documentIds(5));
  const people = Array.from({ length: 20 }, (_, index) => `person-${index}`);
  const claims = await Promise.all(people.map((person) => claimNext(db, person)));
  const documents = claims.filter((claim) => claim !== null).map((claim) => claim.document.docId);
  expect(documents).toHaveLength(5);
  expect(new Set(documents).size).toBe(5);
});

test('nobody ever holds a document that somebody else holds, through many rounds', async () => {
  await importReceipts(db, ...documentIds(12));
  const holders = new Map<string, string>();
  let clashes = 0;
  let claimed = 0;

  async function work(person: string): Promise<void> {
    for (let round = 0; round < 15; round += 1) {
      const claim = await claimNext(db, person);
      if (!claim) continue;
      const { docId } = claim.document;
      claimed += 1;
      if (holders.has(docId)) clashes += 1;
      holders.set(docId, person);
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 4));
      holders.delete(docId);
      await releaseClaim(db, person, docId, claim.claim.token, 'released');
    }
  }
  await Promise.all(Array.from({ length: 8 }, (_, index) => work(`person-${index}`)));
  expect(claimed).toBe(120);
  expect(clashes).toBe(0);
});
