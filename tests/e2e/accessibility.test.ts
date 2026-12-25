import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { addHistory } from '../../scripts/demo-data';
import { expect, heading, importDrawn, openDesk, signIn, test } from './desk';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

async function expectNoProblems(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const words = violations.map(
    ({ id, help, nodes }) => `${id}: ${help}\n  ${nodes.map((node) => node.target.join(' ')).join('\n  ')}`,
  );
  expect(words).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`${colorScheme}: no page has a problem that axe can find`, () => {
    test.use({ colorScheme });
    test.beforeEach(async ({ context, database }) => {
      await signIn(context, 'reviewer-1');
      await importDrawn(database);
    });

    test('queue', async ({ page, database, context }) => {
      await addHistory(database);
      for (const address of ['/', '/?show=approved', '/?show=passed']) {
        await page.goto(address);
        await expectNoProblems(page);
      }
      await context.clearCookies();
      await page.goto('/');
      await expectNoProblems(page);
    });

    test('review, in all its states', async ({ page }) => {
      await openDesk(page, 'drawn-001');
      await expectNoProblems(page);
      await page.keyboard.press('e');
      await page.keyboard.type('x');
      await page.keyboard.press('Enter');
      await expect(page.getByText(/^An amount needs/)).toBeVisible();
      await expectNoProblems(page);
      await page.keyboard.press('Escape');
      await page.keyboard.press('1');
      await page.keyboard.press('a');
      await expectNoProblems(page);
      await page.keyboard.press('?');
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoProblems(page);
    });

    test('corrections, history, import and the messages', async ({ page, database }) => {
      await page.goto('/corrections');
      await expectNoProblems(page);
      await addHistory(database);
      for (const address of ['/corrections', '/documents/drawn-101', '/import', '/review/nothing']) {
        await page.goto(address);
        await expect(heading(page)).toBeVisible();
        await expectNoProblems(page);
      }
    });
  });
}
