import { current, expect, importAlike, importCord, openDesk, saved, signIn, status, test, valueOf } from './desk';

test.beforeEach(({ context }) => signIn(context, 'reviewer-1'));

test('a second opinion is asked for, shown beside the value, and taken by a person', async ({
  page,
  database,
}) => {
  await importCord(database, '0061');
  await openDesk(page);
  await page.keyboard.press('o');
  await expect(page.getByText('claude-opus-5-6 (recorded) reads 8,250 in the line Total Bayar 8,250')).toBeVisible();
  // It is an opinion. The value is still open, and still what the readers settled on.
  await expect(status(page)).toHaveText('2 values need a decision.');

  await page.keyboard.press('o');
  await expect(status(page)).toHaveText('1 value needs a decision.');
  await expect(valueOf(page, 'total')).toContainText('8,250');
  await saved(page);

  // An answer that is there already is not asked for again.
  await page.reload();
  await expect(current(page)).toHaveAttribute('data-field', 'change');
  // From the change back up to the total.
  for (let step = 0; step < 4; step += 1) await page.keyboard.press('ArrowUp');
  await expect(page.getByText(/reads 8,250 in the line/)).toBeVisible();
  const asked = await database.query(`select 1 from events where type = 'second_opinion'`);
  expect(asked).toHaveLength(1);

  await page.keyboard.press('n');
  await page.keyboard.press('Enter');
  await page.keyboard.press('a');
  await page.keyboard.press('a');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nothing is waiting.');
  await expect
    .poll(async () => (await (await page.request.get('/api/export')).text()).trim().split('\n').length)
    .toBe(2);
  const lines = (await (await page.request.get('/api/export')).text()).trim().split('\n');
  expect(JSON.parse(lines[0] ?? '')).toMatchObject({
    field: 'total',
    action: 'confirmed',
    reason: 'took the second opinion of claude-opus-5-6',
  });
});

test('without somebody to ask there is no button and no key for it', async ({ page, database }) => {
  await importAlike(database, 1);
  await openDesk(page);
  await expect(page.getByRole('button', { name: /Second opinion/ })).toHaveCount(0);
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog')).not.toContainText('second opinion');
});
