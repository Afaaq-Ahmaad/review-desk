import { randomUUID } from 'node:crypto';
import { openEmbedded, openPostgres, type Database } from '@/server/database';
import { importFiles, type ImportLine } from '@/server/import';
import { migrate } from '@/server/migrate';
import { receipt } from '../helpers';

/** The smallest PNG there is: one pixel. */
export const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNiAAAABgADNjd8qAAAAABJRU5ErkJggg==',
  'base64',
);

export type Kind = 'postgres' | 'pglite';

/** An empty database with the schema in it, and a function that removes it again. */
export async function freshDatabase(kind: Kind): Promise<{ db: Database; drop: () => Promise<void> }> {
  if (kind === 'pglite') {
    const db = openEmbedded('memory://');
    await migrate(db);
    return { db, drop: () => db.close() };
  }
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL is not set. Run these tests with `pnpm test:db`.');
  const name = `review_desk_${randomUUID().replace(/-/g, '')}`;
  const admin = openPostgres(url);
  await admin.query(`create database ${name}`);
  const own = new URL(url);
  own.pathname = `/${name}`;
  const db = openPostgres(own.toString());
  await migrate(db);
  return {
    db,
    async drop() {
      await db.close();
      await admin.query(`drop database ${name}`);
      await admin.close();
    },
  };
}

/** Imports receipts that differ from the standard one only where the overrides say so. */
export async function importReceipts(
  db: Database,
  ...overrides: Record<string, unknown>[]
): Promise<ImportLine[]> {
  const files = new Map<string, () => Promise<Buffer>>();
  files.set('images/test-0001.png', async () => PIXEL);
  overrides.forEach((override, index) => {
    const json = JSON.stringify(receipt(override));
    files.set(`${String(index).padStart(3, '0')}.json`, async () => Buffer.from(json));
  });
  return importFiles(db, files);
}

export function documentIds(count: number): { doc_id: string }[] {
  return Array.from({ length: count }, (_, index) => ({
    doc_id: `doc-${String(index + 1).padStart(3, '0')}`,
  }));
}
