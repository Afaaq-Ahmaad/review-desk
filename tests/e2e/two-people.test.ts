import { current, expect, heading, importAlike, openDesk, saved, signIn, status, test, valueOf } from './desk';

test('two people at the same time never get the same document', async ({ browser, database }) => {
  await importAlike(database, 12);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const people = await Promise.all(
    contexts.map(async (context, index) => {
      await signIn(context, `person-${index + 1}`);
      return context.newPage();
    }),
  );
  const seen = await Promise.all(
    people.map(async (page) => {
      const documents: string[] = [];
      await page.goto('/review');
      for (;;) {
        await expect(heading(page)).not.toHaveText(documents.at(-1) ?? '');
        const title = await heading(page).innerText();
        if (title === 'Nothing is waiting.') return documents;
        documents.push(title);
        await page.keyboard.press('2');
        await page.keyboard.press('Enter');
      }
    }),
  );
  const all = seen.flat();
  expect(all).toHaveLength(12);
  expect(new Set(all).size).toBe(12);
  expect(seen.every((documents) => documents.length > 0)).toBe(true);

  await expect
    .poll(() => database.query(`select 1 from documents where state = 'approved'`))
    .toHaveLength(12);
  const mixed = await database.query(
    `select doc_id from events where made_by is not null group by doc_id having count(distinct made_by) > 1`,
  );
  expect(mixed).toEqual([]);
  await Promise.all(contexts.map((context) => context.close()));
});

test('an open document is marked in the queue and closed to others', async ({ browser, database }) => {
  await importAlike(database, 3);
  const [first, second] = await Promise.all([browser.newContext(), browser.newContext()]);
  await signIn(first, 'person-1');
  await signIn(second, 'person-2');
  const one = await first.newPage();
  await openDesk(one, 'doc-001');

  const two = await second.newPage();
  await two.goto('/');
  await expect(two.getByRole('link', { name: /doc-001/ })).toContainText('with person-1');
  await two.goto('/review/doc-001');
  await expect(heading(two)).toHaveText('person-1 has doc-001 open.');

  // Leaving puts it back.
  await one.getByRole('link', { name: 'Queue' }).click();
  await expect(one.getByRole('link', { name: /doc-001/ })).not.toContainText('with');
  await openDesk(two, 'doc-001');
  await first.close();
  await second.close();
});

test('changes that come too late are shown, not lost in silence', async ({ browser, database }) => {
  await importAlike(database, 1);
  const [first, second] = await Promise.all([browser.newContext(), browser.newContext()]);
  await signIn(first, 'person-1');
  await signIn(second, 'person-2');
  const one = await first.newPage();
  await openDesk(one);
  await first.setOffline(true);
  await one.keyboard.press('2');
  await expect(one.getByText('No connection. 1 change is kept here and will be sent.')).toBeVisible();

  // Longer than the lease later, somebody else takes the document.
  await database.query(`update documents set claim_expires_at = now() - interval '1 second'`);
  const two = await second.newPage();
  await openDesk(two, 'doc-001');
  await first.setOffline(false);

  const notice = one.getByRole('alert').filter({ hasText: 'went to person-2' });
  await expect(notice).toContainText('Total 45,500');
  await expect(heading(one)).toHaveText('person-2 has doc-001 open.');
  await notice.getByRole('button', { name: 'I have seen this' }).click();
  await expect(notice).toBeHidden();
  await expect(valueOf(two, 'total')).toHaveText('Total: 46,500');
  await first.close();
  await second.close();
});

test.describe('nothing is lost', () => {
  test.beforeEach(({ context }) => signIn(context, 'reviewer-1'));

  test('on a refresh, not even half a word', async ({ page, database }) => {
    await importAlike(database, 2);
    await openDesk(page);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await page.keyboard.press('e');
    await page.keyboard.type('45,');
    await page.reload();

    const input = page.getByRole('textbox', { name: 'Total' });
    await expect(input).toHaveValue('45,');
    await expect(input).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowUp');
    await expect(current(page)).toHaveAttribute('data-field', 'subtotal');
    await expect(page.getByRole('row', { name: /Subtotal/ })).toContainText('Decided.');
  });

  test('on a refresh while the connection is down', async ({ page, database }) => {
    await importAlike(database, 1);
    await openDesk(page);
    await page.route('**/api/documents/**/events', (route) => route.abort());
    await page.keyboard.press('2');
    await expect(page.getByText(/^No connection/)).toBeVisible();
    expect(await database.query(`select 1 from events where type = 'settle'`)).toEqual([]);

    await page.unroute('**/api/documents/**/events');
    await page.reload();
    await expect(valueOf(page, 'total')).toContainText('45,500');
    await saved(page);
    expect(await database.query(`select 1 from events where type = 'settle'`)).toHaveLength(1);
  });

  test('when the review screen is closed before the approval was sent', async ({ page, database }) => {
    await importAlike(database, 1);
    await openDesk(page);
    await page.route('**/api/documents/**/events', (route) => route.abort());
    await page.keyboard.press('2');
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('Nothing is waiting.');
    await page.goto('/?show=approved');
    await expect(page.getByText('No connection. 2 changes are kept here and will be sent.')).toBeVisible();

    await page.unroute('**/api/documents/**/events');
    await expect(page.getByRole('link', { name: /doc-001/ })).toBeVisible();
    await expect(page.getByText(/^No connection/)).toBeHidden();
  });

  test('when the connection drops, and work goes on meanwhile', async ({ page, context, database }) => {
    await importAlike(database, 3);
    await openDesk(page);
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    await page.keyboard.press('2');
    await page.keyboard.press('Enter');
    // The next document was loaded in advance.
    await expect(heading(page)).toHaveText('doc-002');
    await page.keyboard.press('2');
    await expect(page.getByText('No connection. 3 changes are kept here and will be sent.')).toBeVisible();

    await context.setOffline(false);
    await saved(page);
    const [first] = await database.query<{ state: string }>(
      `select state from documents where doc_id = 'doc-001'`,
    );
    expect(first?.state).toBe('approved');
    expect(await database.query(`select 1 from events where type = 'settle'`)).toHaveLength(2);
  });

  test('when only the answer is lost, the change is not made twice', async ({ page, database }) => {
    await importAlike(database, 1);
    await openDesk(page);
    let calls = 0;
    await page.route('**/api/documents/**/events', async (route) => {
      calls += 1;
      if (calls > 1) return route.continue();
      await route.fetch();
      return route.abort();
    });
    await page.keyboard.press('2');
    await expect.poll(() => calls).toBeGreaterThan(1);
    await saved(page);
    await expect(status(page)).toHaveText('Ready to approve.');
    expect(await database.query(`select 1 from events where type = 'settle'`)).toHaveLength(1);
  });
});
