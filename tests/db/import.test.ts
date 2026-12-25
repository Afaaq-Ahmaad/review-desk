import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Database } from '@/server/database';
import { claimNext, saveEvents } from '@/server/documents';
import { formatReport, importFiles } from '@/server/import';
import { event, receipt } from '../helpers';
import { freshDatabase, importReceipts, PIXEL } from './support';

let db: Database;
let drop: () => Promise<void>;

beforeEach(async () => ({ db, drop } = await freshDatabase('postgres')));
afterEach(() => drop());

test('good files go in although a file beside them is bad', async () => {
  const report = await importReceipts(db, { doc_id: 'good' }, { doc_id: 'bad', route: 'robot' });
  expect(formatReport(report)).toBe(
    [
      'queued    good',
      'rejected  001.json',
      '            route must be auto or human',
      '1 of 2 documents imported.',
    ].join('\n'),
  );
  expect(await db.query('select doc_id from documents')).toEqual([{ doc_id: 'good' }]);
});

describe('images', () => {
  const importWith = (images: Record<string, Buffer>) =>
    importFiles(
      db,
      new Map([
        ['batch/a.json', async () => Buffer.from(JSON.stringify(receipt()))],
        ...Object.entries(images).map(([name, bytes]) => [name, async () => bytes] as const),
      ]),
    );

  test('are looked for beside the JSON file, and by name alone', async () => {
    expect((await importWith({ 'batch/images/test-0001.png': PIXEL }))[0]?.outcome).toBe('queued');
    expect((await importWith({ 'test-0001.png': PIXEL }))[0]?.outcome).toBe('unchanged');
  });

  test('a missing image is named with the place it should be in', async () => {
    expect((await importWith({}))[0]?.notes).toEqual([
      'image "images/test-0001.png" is not in the import; it was looked for at batch/images/test-0001.png',
    ]);
  });

  test('a file that only pretends to be an image is refused', async () => {
    const html = Buffer.from('<script>alert(1)</script>');
    expect((await importWith({ 'test-0001.png': html }))[0]?.notes).toEqual([
      'image "images/test-0001.png" is not a readable PNG, JPEG or WebP file',
    ]);
  });
});

describe('the same document again', () => {
  test('with the same content changes nothing', async () => {
    await importReceipts(db, {});
    expect((await importReceipts(db, {}))[0]?.outcome).toBe('unchanged');
  });

  test('with new content replaces it while nobody has started', async () => {
    await importReceipts(db, {});
    const [line] = await importReceipts(db, { run: { id: 'run-2', started_at: '2026-12-26T12:00:00Z' } });
    expect(line).toMatchObject({ outcome: 'replaced', notes: ['replaces the version of run run-1'] });
  });

  test('is refused once a person has worked on it', async () => {
    await importReceipts(db, {});
    const claim = await claimNext(db, 'ann');
    const settle = event({
      type: 'settle',
      field: 'total',
      before: null,
      after: '45,500',
      via: { how: 'typed' },
    });
    await saveEvents(db, 'ann', 'test-0001', claim?.claim.token ?? '', [settle]);
    const [line] = await importReceipts(db, { route_reasons: [] });
    expect(line?.outcome).toBe('rejected');
    expect(line?.notes[0]).toContain('a person has worked on it');
  });
});
