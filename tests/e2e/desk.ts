import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { openPostgres, type Database } from '@/server/database';
import { filesUnder, importFiles } from '@/server/import';
import { receipt } from '../helpers';
import { PIXEL } from '../db/support';

export { expect };

/** Every test starts with an empty database and puts in what it needs. */
export const test = base.extend<{ database: Database }>({
  // Playwright insists on the empty pattern.
  // oxlint-disable-next-line no-empty-pattern
  database: async ({}, use) => {
    const database = openPostgres(process.env['TEST_DATABASE_URL'] ?? '');
    await database.script(
      `alter table events disable trigger events_append_only;
       truncate corrections, events, documents, images, reviewers;
       alter table events enable trigger events_append_only;`,
    );
    await use(database);
    await database.close();
  },
});

export async function importDrawn(database: Database, ...names: string[]): Promise<void> {
  const all = await filesUnder('samples/drawn/queue');
  const wanted = [...all].filter(
    ([file]) => !file.endsWith('.json') || names.length === 0 || names.includes(file.slice(0, -5)),
  );
  await importFiles(database, new Map(wanted));
}

/** One of the real receipts. */
export async function importCord(database: Database, number: string): Promise<void> {
  const all = await filesUnder('samples/cord');
  const isWanted = (file: string): boolean => !file.endsWith('.json') || file.endsWith(`${number}.json`);
  await importFiles(database, new Map([...all].filter(([file]) => isWanted(file))));
}

/** Documents that are all alike, with the names doc-001, doc-002 and so on. */
export async function importAlike(database: Database, count: number): Promise<void> {
  const files = new Map([['images/test-0001.png', async () => PIXEL]]);
  for (let number = 1; number <= count; number += 1) {
    const name = `doc-${String(number).padStart(3, '0')}`;
    files.set(`${name}.json`, async () => Buffer.from(JSON.stringify(receipt({ doc_id: name }))));
  }
  await importFiles(database, files);
}

export async function signIn(context: BrowserContext, reviewer: string): Promise<void> {
  await context.addCookies([
    { name: 'review-desk-reviewer', value: reviewer, url: 'http://localhost:4321' },
  ]);
}

/** Opens the review screen and waits until a document is there. */
export async function openDesk(page: Page, docId?: string): Promise<void> {
  await page.goto(docId ? `/review/${docId}` : '/review');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(docId ?? /./);
  await expect(page.getByRole('button', { name: /^Approve/ })).toBeVisible();
}

export const heading = (page: Page) => page.getByRole('heading', { level: 1 });
export const valueOf = (page: Page, key: string) => page.locator(`[data-field="${key}"]`);
export const current = (page: Page) => page.locator('[data-field][aria-current]');
export const status = (page: Page) => page.getByRole('status').first();
export const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible();
