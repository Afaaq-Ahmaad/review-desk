import { current, expect, heading, importAlike, importDrawn, openDesk, saved, signIn, status, test, valueOf } from './desk';

test.beforeEach(({ context }) => signIn(context, 'reviewer-1'));

test('a document from the queue to the export, without the mouse', async ({ page, database }) => {
  await importDrawn(database, 'drawn-001', 'drawn-002');
  await page.goto('/');
  await expect(heading(page)).toHaveText('2 documents need a person');
  await page.keyboard.press('Enter');

  await expect(heading(page)).toHaveText('drawn-001');
  await expect(current(page)).toHaveAttribute('data-field', 'total');
  await expect(status(page)).toHaveText('1 value needs a decision.');
  await expect(page.getByText(/^Subtotal and tax make 22\.25, but the total says/)).toBeVisible();

  // Reader 2 has it right.
  await page.keyboard.press('2');
  await expect(valueOf(page, 'total')).toContainText('22.25');
  await expect(page.getByText('Subtotal and tax make the total, 22.25.')).toBeVisible();
  await expect(status(page)).toHaveText('Ready to approve.');

  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('drawn-002');
  await expect(status(page)).toHaveText('drawn-001 approved, U takes it back. 2 values need a decision.');
  await page.keyboard.press('Enter');
  await expect(current(page)).toHaveAttribute('data-field', 'change');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('Nothing is waiting.');

  const lines = (await (await page.request.get('/api/export')).text()).trimEnd().split('\n');
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    expect.objectContaining({
      doc_id: 'drawn-001',
      field: 'total',
      after: '22.25',
      action: 'corrected',
      reason: 'took the value of ocr_text',
      corrected_by: 'reviewer-1',
    }),
    expect.objectContaining({ doc_id: 'drawn-002', field: 'total', action: 'confirmed' }),
    expect.objectContaining({ doc_id: 'drawn-002', field: 'change', action: 'confirmed' }),
  ]);
});

test('checks follow every keystroke', async ({ page, database }) => {
  await importAlike(database, 1);
  await openDesk(page);
  await page.keyboard.press('e');
  const input = page.getByRole('textbox', { name: 'Total' });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('46,500');

  await page.keyboard.type('45,5');
  await expect(page.getByText('Subtotal is 45,500, but the total says 45.50. They are 45,454.50 apart.')).toBeVisible();
  await page.keyboard.type('00');
  await expect(page.getByText('Subtotal and total are the same, 45,500.')).toBeVisible();

  // Escape leaves everything as it was.
  await page.keyboard.press('Escape');
  await expect(valueOf(page, 'total')).toHaveText('Total: 46,500');
  await expect(page.getByText(/They are 1,000 apart/)).toBeVisible();
});

test('a value that is no amount is refused with a reason', async ({ page, database }) => {
  await importAlike(database, 1);
  await openDesk(page);
  await page.keyboard.press('e');
  await page.keyboard.type('none');
  await page.keyboard.press('Enter');
  await expect(page.getByText('An amount needs at least one digit, for example 45,500.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Total' })).toBeFocused();
});

test('a failed check has to be seen before the document is approved', async ({ page, database }) => {
  await importAlike(database, 2);
  await openDesk(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('a');
  await expect(status(page)).toHaveText('One check still fails. Approve again if the document really says so.');
  await expect(heading(page)).toHaveText('doc-001');
  await page.keyboard.press('a');
  await expect(heading(page)).toHaveText('doc-002');
});

test('undo goes back step by step, through an approval as well', async ({ page, database }) => {
  await importAlike(database, 2);
  await openDesk(page);
  await page.keyboard.press('2');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('doc-002');
  await expect(status(page)).toHaveText('doc-001 approved, U takes it back. 1 value needs a decision.');

  await page.keyboard.press('u');
  await expect(heading(page)).toHaveText('doc-001');
  await expect(valueOf(page, 'total')).toContainText('45,500');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(valueOf(page, 'total')).toHaveText('Total: 46,500');
  await expect(status(page)).toHaveText('Undone.');
  await page.keyboard.press('u');
  await expect(status(page)).toHaveText('There is nothing to undo.');
  await saved(page);

  const types = await database.query<{ type: string }>(
    `select type from events where doc_id = 'doc-001' and type not in ('imported', 'claimed') order by seq`,
  );
  expect(types.map((row) => row.type)).toEqual(['settle', 'approve', 'reopen', 'undo']);
  expect(await database.query('select 1 from corrections where withdrawn_at is null')).toEqual([]);
});

test('items: move, correct, add and remove', async ({ page, database }) => {
  await importDrawn(database, 'drawn-003');
  await openDesk(page);
  // Everything is agreed and a sum fails, so the work starts at the prices.
  await expect(current(page)).toHaveAttribute('data-field', 'line_items.0.price');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect(current(page)).toHaveAttribute('data-field', 'line_items.1.qty');
  await page.keyboard.press('ArrowRight');

  await page.keyboard.press('i');
  await expect(page.getByRole('textbox', { name: 'Item 6 name' })).toBeFocused();
  await page.keyboard.type('Extra');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await page.keyboard.type('9.99');
  await page.keyboard.press('Tab');
  await expect(valueOf(page, 'line_items.5.price')).toHaveText('Item 6 price: 9.99');

  await valueOf(page, 'line_items.5.price').focus();
  await page.keyboard.press('Delete');
  await expect(valueOf(page, 'line_items.5.price')).toHaveCount(0);
  await expect(status(page)).toHaveText('Item 6 removed. U brings it back.');
});

test('a key that is held down never decides', async ({ page, database }) => {
  await importAlike(database, 3);
  await openDesk(page);
  await page.keyboard.down('Enter');
  for (let repeat = 0; repeat < 10; repeat += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(heading(page)).toHaveText('doc-001');
  await expect(status(page)).toHaveText('Nothing is open, but one check fails.');
});

test('the shortcut sheet opens, closes, and can switch single letters off', async ({ page, database }) => {
  await importAlike(database, 1);
  await openDesk(page);
  await page.keyboard.press('?');
  const sheet = page.getByRole('dialog', { name: 'Keyboard' });
  await expect(sheet).toBeVisible();
  // Keys belong to the sheet while it is open.
  await page.keyboard.press('2');
  await sheet.getByRole('checkbox').uncheck();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(valueOf(page, 'total')).toHaveText('Total: 46,500');

  await page.keyboard.press('2');
  await expect(valueOf(page, 'total')).toHaveText('Total: 46,500');
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('Nothing is open, but one check fails.');
});

test('the mark on the picture follows the field, and F brings it close', async ({ page, database }) => {
  await importDrawn(database, 'drawn-002');
  await openDesk(page);
  const mark = page.getByTestId('field-box');
  /** Where the mark is once it has stopped moving. */
  const place = async () => {
    const now = async () => (await mark.boundingBox()) ?? { y: 0, width: 0 };
    for (let before = await now(); ; ) {
      await page.waitForTimeout(100);
      const after = await now();
      if (after.y === before.y && after.width === before.width) return after;
      before = after;
    }
  };
  const total = await place();
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await place()).y).toBeLessThan(total.y);
  const above = await place();

  await page.keyboard.press('f');
  await expect.poll(async () => (await place()).width).toBeGreaterThan(above.width * 1.5);
  await page.keyboard.press('0');
  await expect.poll(async () => Math.round((await place()).width)).toBe(Math.round(above.width));
});
