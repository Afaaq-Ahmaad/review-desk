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
    set: question.set,
    doc_id: question.doc_id,
    field: question.field,
    label: question.label,
    vote: question.put_forward,
    vote_is_right: isRight(question, question.put_forward),
    model: value,
    /** False when the model said that it cannot read the value. Then the desk offers nothing. */
    model_answers: readable,
    model_is_right: readable && isRight(question, value),
    milliseconds: recording.milliseconds,
  };
});
type Row = (typeof rows)[number];

function summarise(some: readonly Row[]) {
  const count = (matches: (row: Row) => boolean): number => some.filter(matches).length;
  const onlyModel = count((row) => row.model_is_right && !row.vote_is_right);
  const onlyVote = count((row) => row.vote_is_right && !row.model_is_right);
  const times = some.map((row) => row.milliseconds).toSorted((a, b) => a - b);
  return {
    values: some.length,
    documents: new Set(some.map((row) => row.doc_id)).size,
    vote_right: count((row) => row.vote_is_right),
    model_right: count((row) => row.model_is_right),
    model_wrong: count((row) => row.model_answers && !row.model_is_right),
    model_cannot_read_it: count((row) => !row.model_answers),
    only_model_right: onlyModel,
    only_vote_right: onlyVote,
    /** Two-sided exact sign test on the values where only one of the two was right. */
    sign_test_p: signTest(onlyModel, onlyVote),
    median_seconds: Math.round((times[Math.floor(times.length / 2)] ?? 0) / 10) / 100,
  };
}

function signTest(wins: number, losses: number): number {
  const all = wins + losses;
  let tail = 0;
  let ways = 1;
  for (let k = 0; k <= Math.min(wins, losses); k += 1) {
    tail += ways / 2 ** all;
    ways = (ways * (all - k)) / (k + 1);
  }
  return Number(Math.min(1, 2 * tail).toPrecision(2));
}

mkdirSync('results', { recursive: true });
const sets = Object.fromEntries(
  [...new Set(rows.map((row) => row.set))].map((set) => [set, summarise(rows.filter((row) => row.set === set))]),
);
const report = {
  what: 'Values that three readers disagreed on in the CORD v2 validation receipts. The model saw the photograph and the name of the field, not what the readers had said.',
  readers: 'receipt-quorum, as its readers were on 25 December 2026',
  model: DEFAULT_MODEL,
  effort: 'low',
  asked_through: 'the claude command line, with the prompt and the schema of the application',
  sets,
  values: rows,
};
writeFileSync(FILE, `${JSON.stringify(report, null, 2)}\n`);
console.log(sets);
