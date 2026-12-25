import { describe, expect, test } from 'vitest';
import { parseExtraction } from '@/core/extraction';
import { field, receipt } from '../helpers';

function problems(overrides: Record<string, unknown>): string[] {
  const result = parseExtraction(JSON.stringify(receipt(overrides)));
  return result.ok ? [] : result.problems;
}

test('reads a good document', () => {
  expect(parseExtraction(JSON.stringify(receipt())).ok).toBe(true);
});

test('keeps keys that a newer producer may add', () => {
  const result = parseExtraction(JSON.stringify(receipt({ language: 'id' })));
  expect(result.ok && result.extraction['language']).toBe('id');
});

describe('says what is wrong and where', () => {
  test('not JSON', () => {
    const result = parseExtraction('{"doc_id": ');
    expect(result.ok ? [] : result.problems[0]).toMatch(/^is not valid JSON: /);
  });

  test('a list instead of one document', () => {
    const result = parseExtraction('[]');
    expect(result.ok ? [] : result.problems).toEqual(['must be one JSON object per file']);
  });

  test('a missing key', () => {
    expect(problems({ doc_id: undefined })).toEqual(['doc_id is not there']);
  });

  test('a wrong type', () => {
    expect(problems({ fields: 'none' })).toEqual(['fields must be an array']);
  });

  test('another schema version', () => {
    expect(problems({ schema_version: 2 })).toEqual([
      'schema_version must be 1; this version of review-desk reads extraction v1',
    ]);
  });

  test('a box in pixels', () => {
    const total = { ...field('total', '1', ['1']), box: [120, 300, 80, 20] };
    expect(problems({ fields: [total] })).toEqual([
      'fields[0].box has a value outside 0 to 1: [120, 300, 80, 20]. Are these pixels?',
    ]);
  });

  test('a box that leaves the image', () => {
    const total = { ...field('total', '1', ['1']), box: [0.9, 0.5, 0.2, 0.1] };
    expect(problems({ fields: [total] })).toEqual([
      'fields[0].box ends outside the image: x + w is 1.1',
    ]);
  });

  test('an image path that leaves the folder', () => {
    expect(problems({ image: '../../secrets.png' })).toEqual([
      'image must be a relative path inside the import folder',
    ]);
  });

  test('two problems at once', () => {
    expect(problems({ route: 'robot', fields: [] })).toEqual([
      'fields is empty: there is nothing to review',
      'route must be auto or human',
    ]);
  });

  test('the same field twice', () => {
    const total = field('total', '1', ['1']);
    expect(problems({ fields: [total, total] })).toEqual(['fields[1].name repeats the field "total"']);
  });

  test('a missing field that has a value', () => {
    expect(problems({ fields: [field('total', '9', ['9'], 'missing')] })).toEqual([
      'fields[0].status is "missing", but the field has the value "9"',
    ]);
  });
});
