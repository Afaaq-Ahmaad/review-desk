import path from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, heading, importAlike, openDesk, saved, signIn, test, valueOf } from './desk';
import { receipt } from '../helpers';
import { PIXEL } from '../db/support';

test('a first visit asks for a name and goes to the first document', async ({ page, database }) => {
  await importAlike(database, 1);
  await page.goto('/');
  await page.getByLabel('Your name, for the record').fill('Ann Example');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('doc-001');
  await expect(page.getByRole('button', { name: 'Reviewing as ann-example' })).toBeVisible();
});

test('on a first visit Enter is enough', async ({ page, database }) => {
  await importAlike(database, 1);
  await page.goto('/');
  await expect(page.getByLabel('Your name, for the record')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('doc-001');
});

test('import: a good folder goes in, and a bad file says why it does not', async ({
  page,
  context,
  database,
}) => {
  await signIn(context, 'reviewer-1');
  const folder = await mkdtemp(path.join(tmpdir(), 'review-desk-'));
  await mkdir(path.join(folder, 'images'));
  await writeFile(path.join(folder, 'images/test-0001.png'), PIXEL);
  await writeFile(path.join(folder, 'good.json'), JSON.stringify(receipt()));
  await writeFile(
    path.join(folder, 'bad.json'),
    JSON.stringify(receipt({ doc_id: 'bad one', route: 'robot' })),
  );
  await page.goto('/import');
  await page.getByLabel('Folder to import').setInputFiles(folder);
  await expect(page.getByRole('heading', { name: '1 of 2 documents imported' })).toBeVisible();
  await expect(page.getByText('route must be auto or human')).toBeVisible();
  await expect(page.getByText(/^doc_id may use letters/)).toBeVisible();
  expect(await database.query('select doc_id from documents')).toEqual([{ doc_id: 'test-0001' }]);
});

test('history: who, when, before and after, and an old approval can be undone', async ({
  page,
  context,
  database,
}) => {
  await signIn(context, 'reviewer-1');
  await importAlike(database, 1);
  await openDesk(page);
  await page.keyboard.press('2');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('Nothing is waiting.');

  await page.goto('/?show=approved');
  await page.getByRole('link', { name: /doc-001/ }).click();
  const change = page.getByRole('row', { name: /Corrected Total/ });
  await expect(change).toContainText('reviewer-1');
  await expect(change).toContainText('46,500');
  await expect(change).toContainText('45,500');

  await page.getByRole('button', { name: 'Undo the approval' }).click();
  await expect(valueOf(page, 'total')).toContainText('45,500');
  await saved(page);
  expect(await (await page.request.get('/api/export')).text()).toBe('');
});

test('the corrections page counts what people changed', async ({ page, context, database }) => {
  await signIn(context, 'reviewer-1');
  await importAlike(database, 2);
  await openDesk(page);
  await page.keyboard.press('2');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('doc-002');
  await page.keyboard.press('Enter');
  await page.keyboard.press('a');
  await page.keyboard.press('a');
  await expect(heading(page)).toHaveText('Nothing is waiting.');
  await expect
    .poll(() => database.query(`select 1 from documents where state = 'approved'`))
    .toHaveLength(2);

  await page.goto('/corrections');
  await expect(heading(page)).toHaveText('People changed 1 of 2 values they decided on');
  const cells = page.getByRole('row', { name: /^Total/ }).getByRole('cell');
  await expect(cells).toHaveText(['1 of 2', '1 of 2', '1 of 2', '1 of 2']);
});

test('requests from other sites are refused', async ({ page, context, database }) => {
  await signIn(context, 'reviewer-1');
  await importAlike(database, 1);
  const response = await page.request.post('/api/claims', {
    data: { except: [] },
    headers: { 'sec-fetch-site': 'cross-site' },
  });
  expect(response.status()).toBe(403);
});
