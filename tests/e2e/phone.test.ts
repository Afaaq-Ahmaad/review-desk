import { expect, heading, importDrawn, openDesk, signIn, test, valueOf } from './desk';

test('a document on a phone, with a thumb', async ({ page, context, database }) => {
  await signIn(context, 'reviewer-1');
  await importDrawn(database, 'drawn-001', 'drawn-002');
  await openDesk(page, 'drawn-001');
  await page.getByRole('button', { name: /^Take ocr_text/ }).tap();
  await expect(valueOf(page, 'total')).toContainText('22.25');
  await page.getByRole('button', { name: /^Approve/ }).tap();
  await expect(heading(page)).toHaveText('drawn-002');
});

test('no page is wider than the phone', async ({ page, context, database }) => {
  await signIn(context, 'reviewer-1');
  await importDrawn(database);
  for (const address of ['/', '/review', '/corrections', '/import', '/documents/drawn-001']) {
    await page.goto(address);
    await expect(heading(page)).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, address).toBe(0);
  }
});
