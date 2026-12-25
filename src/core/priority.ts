import type { Extraction } from './extraction';
import { isInDoubt, labelFor, meaningOf, type Field } from './fields';
import { checksOf, replay, subjectOf } from './review';

/**
 * Why a document was sent to a person, and which one to do first.
 *
 * A document is worth more when the fields in doubt matter more, when the readers are further
 * apart, and when the arithmetic does not work. The score is a plain sum, so that anybody can
 * work out by hand why one document is above another.
 */

const WEIGHTS: Record<string, number> = {
  total: 5,
  subtotal: 3,
  tax: 2,
  service: 2,
  service_charge: 2,
  discount: 2,
  cash: 1,
  change: 1,
};
const DEFAULT_WEIGHT = 2;
const FAILED_CHECK = 3;

export interface Reason {
  kind: 'disputed' | 'missing' | 'check' | 'producer';
  /** Key of the field, or id of the check. */
  about: string;
  label: string;
  words: string;
}

export function weightOf(key: string): number {
  return WEIGHTS[key] ?? DEFAULT_WEIGHT;
}

/** 0 when all readers agree, close to 1 when every reader says something else. */
export function doubtOf(field: Field): number {
  if (field.votes.length === 0) return isInDoubt(field) ? 1 : 0;
  const largest = Math.max(...countVotes(field).values());
  return 1 - largest / field.votes.length;
}

export function scoreOf(extraction: Extraction): number {
  const subject = subjectOf(extraction);
  const state = replay(subject, []);
  const fields = subject.fields
    .filter(isInDoubt)
    .reduce((sum, field) => sum + weightOf(field.key) * (1 + doubtOf(field)), 0);
  const failed = checksOf(state).filter((check) => check.ok === false).length * FAILED_CHECK;
  return Math.round((fields + failed) * 100) / 100;
}

export function reasonsFor(extraction: Extraction): Reason[] {
  const subject = subjectOf(extraction);
  const reasons: Reason[] = [];
  const doubtful = subject.fields
    .filter(isInDoubt)
    .sort((a, b) => weightOf(b.key) - weightOf(a.key));

  for (const field of doubtful) {
    reasons.push({
      kind: field.status === 'missing' ? 'missing' : 'disputed',
      about: field.key,
      label: field.label,
      words: field.status === 'missing' ? 'not found by any reader' : splitInWords(field),
    });
  }
  const failed = checksOf(replay(subject, [])).filter((check) => check.ok === false);
  for (const check of failed) {
    reasons.push({ kind: 'check', about: check.id, label: 'Failed check', words: check.words });
  }

  const covered = new Set(reasons.map((reason) => reason.about));
  for (const text of extraction.route_reasons) {
    const about = text.split(':', 1)[0]?.trim() ?? '';
    if (covered.has(about)) continue;
    const rest = text.slice(about.length + 1).trim();
    const isField = subject.fields.some((field) => field.key === about);
    reasons.push({
      kind: 'producer',
      about: isField ? about : text,
      label: isField ? labelFor(about) : 'Readers',
      words: isField ? rest : text,
    });
  }
  return reasons;
}

/** "22.75, 22.25 or 27.25", or "8,250 from 2 readers, 1,800 from 1". */
function splitInWords(field: Field): string {
  if (field.votes.length < 2) return 'only one reader found it';
  const printed = new Map<string, string>();
  for (const { value } of field.votes) {
    const meaning = meaningOf(field.kind, value) ?? '';
    if (!printed.has(meaning)) printed.set(meaning, value ?? 'nothing');
  }
  const [first, ...others] = [...countVotes(field)]
    .sort(([, a], [, b]) => b - a)
    .map(([meaning, count]) => ({ words: printed.get(meaning) ?? '', count }));
  if (!first) return 'no reader answered';
  if (first.count === 1) {
    const words = [first, ...others].map((group) => group.words);
    return `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;
  }
  const rest = others.map(({ words, count }) => `, ${words} from ${count}`).join('');
  return `${first.words} from ${first.count} readers${rest}`;
}

function countVotes(field: Field): Map<string, number> {
  const counts = new Map<string, number>();
  for (const vote of field.votes) {
    const meaning = meaningOf(field.kind, vote.value) ?? '';
    counts.set(meaning, (counts.get(meaning) ?? 0) + 1);
  }
  return counts;
}
