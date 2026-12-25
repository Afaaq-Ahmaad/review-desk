import { describe, expect, test } from 'vitest';
import { readRecordings, RecordedAsker } from '@/second-opinion/recorded';
import { sampleQuestions } from '../../scripts/record-samples';

const recordings = readRecordings('samples/second-opinion.jsonl');
const questions = sampleQuestions();

describe('the recorded second opinions', () => {
  test('answer every value in doubt in the samples, and the prompt has not changed since', () => {
    const asker = new RecordedAsker(recordings);
    const unanswered = questions.filter((question) => !asker.canAnswer(question.request));
    expect(unanswered.map(({ docId, field }) => `${docId} ${field}`)).toEqual([]);
  });

  test('hold nothing else', () => {
    const keys = new Set(questions.map((question) => question.request.key));
    expect(recordings.filter((recording) => !keys.has(recording.key))).toEqual([]);
  });
});
