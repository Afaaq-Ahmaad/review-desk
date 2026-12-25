import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** The numbers in the README are the numbers in the results. When one changes, this fails. */
const readme = readFileSync('README.md', 'utf8').replace(/\s+/g, ' ');
const results = (name: string) => JSON.parse(readFileSync(`results/${name}.json`, 'utf8'));

describe('the README says what was measured', () => {
  const { summary: speed, pauses } = results('speed');
  const { sets, values } = results('second-opinion');
  const { photographs: clear, 'poor copies': poor } = sets;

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
    `clear photographs | ${clear.vote_right} of ${clear.values} | ${clear.model_right} of ${clear.values} |`,
    `damaged on purpose | ${poor.vote_right} of ${poor.values} | ${poor.model_right} of ${poor.values} |`,
    `${clear.values} values in the photographs as they are, and ${poor.values} in copies`,
    `it was wrong once and said ${poor.model_cannot_read_it} times that it could not read the value`,
    `The vote was right in ${poor.only_vote_right} of those ${poor.model_cannot_read_it}.`,
    `On the clear photographs ${clear.only_model_right} values make the difference`,
    `p = ${clear.sign_test_p})`,
    `(${poor.only_model_right} values against ${poor.only_vote_right})`,
  ])('second opinion: %s', (words) => expect(readme).toContain(words));

  test('second opinion: what the README says in words', () => {
    expect(clear.only_vote_right).toBe(0);
    expect(poor.model_wrong).toBe(1);
    expect(poor.sign_test_p).toBeLessThan(0.001);
    type Value = { set: string; vote_is_right: boolean; model_is_right: boolean; model_answers: boolean };
    const onlyVote = (values as Value[]).filter((value) => value.vote_is_right && !value.model_is_right);
    expect(onlyVote.every((value) => !value.model_answers)).toBe(true);
  });
});
