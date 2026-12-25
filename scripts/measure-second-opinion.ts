/**
 * Is the second opinion right more often than the vote of the readers, on the values that they
 * could not agree on? Reads the stored answers only, so it costs nothing and always says the same.
 *
 *   pnpm measure:second-opinion
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { normaliseNumber } from '../src/core/money';
import { DEFAULT_MODEL } from '../src/second-opinion/question';
import { readRecordings } from '../src/second-opinion/recorded';
import { ANSWERS, readQuestions, requestOf, type MeasuredQuestion } from './second-opinion-questions';

const FILE = 'results/second-opinion.json';

/** "Disc 0" and no discount at all are the same thing on a receipt, and the labels mix them. */
const ZERO_IS_NOTHING = new Set(['discount', 'service', 'tax']);

function isRight(question: MeasuredQuestion, value: string | null): boolean {
  const amount = (text: string | null): string | null => {
    // A discount is printed with or without a minus sign.
    const number = normaliseNumber(text)?.replace(/^-/, '') ?? null;
    return number === '0' && ZERO_IS_NOTHING.has(question.field) ? null : number;
  };
  return amount(value) === amount(question.label);
}

const answers = new Map(readRecordings(ANSWERS).map((recording) => [recording.key, recording]));
const rows = readQuestions().map((question) => {
  const recording = answers.get(requestOf(question).key);
  if (!recording) throw new Error(`No stored answer: ${question.doc_id} ${question.field}`);
  const { value, readable } = recording.answer;
  return {
    doc_id: question.doc_id,
    field: question.field,
    label: question.label,
    vote: question.put_forward,
    vote_is_right: isRight(question, question.put_forward),
    model: value,
    model_is_right: isRight(question, value),
    model_says_readable: readable,
    milliseconds: recording.milliseconds,
  };
});

const count = (matches: (row: (typeof rows)[number]) => boolean): number => rows.filter(matches).length;
const median = (values: number[]): number =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

const summary = {
  values: rows.length,
  documents: new Set(rows.map((row) => row.doc_id)).size,
  vote_right: count((row) => row.vote_is_right),
  model_right: count((row) => row.model_is_right),
  only_model_right: count((row) => row.model_is_right && !row.vote_is_right),
  only_vote_right: count((row) => row.vote_is_right && !row.model_is_right),
  /** Two-sided exact sign test on the values where only one of the two was right. */
  sign_test_p: signTest(
    count((row) => row.model_is_right && !row.vote_is_right),
    count((row) => row.vote_is_right && !row.model_is_right),
  ),
  median_seconds: Math.round(median(rows.map((row) => row.milliseconds)) / 10) / 100,
};

function signTest(wins: number, losses: number): number {
  const all = wins + losses;
  let tail = 0;
  let ways = 1;
  for (let k = 0; k <= Math.min(wins, losses); k += 1) {
    tail += ways / 2 ** all;
    ways = (ways * (all - k)) / (k + 1);
  }
  return Math.round(Math.min(1, 2 * tail) * 1000) / 1000;
}

mkdirSync('results', { recursive: true });
const report = {
  what: 'Values that three readers disagreed on in the CORD v2 validation receipts. The model saw the photograph and the name of the field, not what the readers had said.',
  model: DEFAULT_MODEL,
  effort: 'low',
  asked_through: 'the claude command line, with the prompt and the schema of the application',
  summary,
  values: rows,
};
writeFileSync(FILE, `${JSON.stringify(report, null, 2)}\n`);
console.log(summary);
