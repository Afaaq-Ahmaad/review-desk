import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** The numbers in the README are the numbers in the results. When one changes, this fails. */
const readme = readFileSync('README.md', 'utf8').replace(/\s+/g, ' ');
const results = (name: string) => JSON.parse(readFileSync(`results/${name}.json`, 'utf8'));

describe('the README says what was measured', () => {
  const { summary: speed, pauses } = results('speed');
  const { summary: opinion } = results('second-opinion');

  test.each([
    `median ${speed.median_seconds.toFixed(1)} s, longest ${speed.longest_seconds.toFixed(1)} s`,
    `| Documents under ten seconds | ${speed.under_ten_seconds} of ${speed.documents} |`,
    `| Keys for a document | median ${speed.median_keystrokes}, most ${speed.most_keystrokes} |`,
    `${speed.median_keystrokes} keys, no mouse, ${speed.median_next_document_ms} ms to the next document`,
    `waits ${pauses.decision_ms / 1000} s before each decision and ${pauses.key_ms / 1000} s for each key`,
  ])('speed: %s', (words) => expect(readme).toContain(words));

  test('speed: the mouse was not used, and the values were right afterwards', () => {
    expect(speed.mouse_events).toBe(0);
    expect(speed.wrong_values_after_review).toBe(0);
  });

  test.each([
    `the model's second opinion was right | ${opinion.model_right} of ${opinion.values} |`,
    `the vote of the three readers was right | ${opinion.vote_right} of ${opinion.values} |`,
    `all ${opinion.values} values, on ${opinion.documents} receipts,`,
    `was right on ${opinion.model_right}, the vote of the readers on ${opinion.vote_right}.`,
    `p = ${opinion.sign_test_p}`,
  ])('second opinion: %s', (words) => expect(readme).toContain(words));

  test('second opinion: there was no value where only the vote was right', () => {
    expect(opinion.only_vote_right).toBe(0);
  });
});
