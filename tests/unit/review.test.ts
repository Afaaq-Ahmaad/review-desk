import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { correctionsOf, toJsonLines } from '@/core/corrections';
import {
  openFields,
  refuse,
  replay,
  settleChange,
  subjectOf,
  valueOf,
  type ReviewChange,
  type ReviewEvent,
  type ReviewState,
} from '@/core/review';
import { event, extraction } from '../helpers';

const TOTAL_CHECK = 'subtotal_tax_service_discount_to_total';
const subject = subjectOf(extraction());

/** Applies changes one after the other, as the browser and the server do. */
function run(...changes: ((state: ReviewState) => ReviewChange)[]): {
  state: ReviewState;
  events: ReviewEvent[];
} {
  const events: ReviewEvent[] = [];
  for (const change of changes) {
    const state = replay(subject, events);
    const next = change(state);
    const refusal = refuse(state, next);
    if (refusal) throw new Error(refusal);
    events.push(event(next));
  }
  return { state: replay(subject, events), events };
}

const settle = (key: string, value: string | null) => (state: ReviewState) =>
  settleChange(state, key, value, { how: 'typed' });
const undoLast = (state: ReviewState): ReviewChange => ({
  type: 'undo',
  target: state.undoable.at(-1)?.id ?? 'nothing',
});
const approve = (): ReviewChange => ({ type: 'approve', failedChecks: [] });
const reopen = (state: ReviewState): ReviewChange => ({
  type: 'reopen',
  target: state.approval?.eventId ?? 'nothing',
});

describe('settling fields', () => {
  test('only the disputed field waits for a person', () => {
    expect(openFields(replay(subject, [])).map((field) => field.key)).toEqual(['total']);
  });

  test('keeping the value confirms it, another value corrects it', () => {
    expect(run(settle('total', '46,500')).state.settled.get('total')?.action).toBe('confirmed');
    expect(run(settle('total', '45,500')).state.settled.get('total')?.action).toBe('corrected');
  });

  test('going back to the value that was read counts as confirmed', () => {
    const { state } = run(settle('total', '45,500'), settle('total', '46,500'));
    expect(state.settled.get('total')?.action).toBe('confirmed');
  });

  test('refuses an amount without digits, an unknown field, and stray spaces', () => {
    const state = replay(subject, []);
    expect(refuse(state, settle('total', 'abc')(state))).toMatch(/at least one digit/);
    expect(refuse(state, settle('tip', '1')(state))).toBe(
      'There is no field "tip" in this document.',
    );
    const spaces = { ...settle('total', '1')(state), after: ' 1' } as ReviewChange;
    expect(refuse(state, spaces)).toBe('The value has spaces around it.');
  });
});

describe('undo', () => {
  test('brings back the value before, and keeps both events', () => {
    const { state, events } = run(settle('total', '45,500'), settle('total', '45,000'), undoLast);
    expect(valueOf(state, 'total')).toBe('45,500');
    expect(events).toHaveLength(3);
  });

  test('an undone undo restores the change', () => {
    const first = run(settle('total', '45,500'), undoLast);
    const undo = first.events.at(-1) as ReviewEvent;
    const events = [...first.events, event({ type: 'undo', target: undo.id })];
    expect(valueOf(replay(subject, events), 'total')).toBe('45,500');
  });

  test('the same change cannot be undone twice', () => {
    const { state, events } = run(settle('total', '45,500'), undoLast);
    const target = events[0]?.id ?? '';
    expect(refuse(state, { type: 'undo', target })).toBe('That change was already undone.');
  });
});

describe('approval', () => {
  test('waits until every disputed field has a decision', () => {
    expect(refuse(replay(subject, []), approve())).toBe('Total needs a decision first.');
  });

  test('a failed check has to be named, so nobody approves it unseen', () => {
    const { state } = run(settle('total', '46,500'));
    expect(refuse(state, approve())).toMatch(/They are 1,000 apart/);
    expect(refuse(state, { type: 'approve', failedChecks: [TOTAL_CHECK] })).toBeNull();
  });

  test('locks the document until the approval is undone', () => {
    const { state } = run(settle('total', '45,500'), approve);
    expect(refuse(state, settle('total', '1')(state))).toMatch(/Undo the approval/);

    const reopened = run(settle('total', '45,500'), approve, reopen).state;
    expect(reopened.approval).toBeNull();
    expect(valueOf(reopened, 'total')).toBe('45,500');
  });
});

describe('item rows', () => {
  const add = (state: ReviewState): ReviewChange => ({ type: 'add_row', row: state.nextRow });

  test('an added row gets a number that is never used again', () => {
    const { state } = run(add, settle('line_items.2.price', '1,000'), undoLast, undoLast);
    expect(state.fields.some((field) => field.row === 2)).toBe(false);
    expect(state.nextRow).toBe(3);
  });

  test('a removed row disappears, and undo brings it back', () => {
    const { state } = run(() => ({ type: 'remove_row', row: 0 }));
    expect(state.fields.some((field) => field.row === 0)).toBe(false);
    const back = run(() => ({ type: 'remove_row', row: 0 }), undoLast).state;
    expect(back.fields.filter((field) => field.row === 0)).toHaveLength(3);
  });
});

describe('export', () => {
  test('has one line for each decision, with the keys of the format', () => {
    const { state } = run(settle('total', '45,500'), approve);
    const [line] = toJsonLines(correctionsOf('test-0001', state)).trimEnd().split('\n');
    expect(JSON.parse(line ?? '')).toEqual({
      doc_id: 'test-0001',
      field: 'total',
      before: '46,500',
      after: '45,500',
      action: 'corrected',
      reason: 'typed from the image',
      corrected_at: expect.stringMatching(/Z$/),
      corrected_by: 'reviewer-1',
    });
  });

  test('is empty before approval', () => {
    expect(correctionsOf('test-0001', run(settle('total', '45,500')).state)).toEqual([]);
  });

  test('a removed item becomes one line for each value it had', () => {
    const { state } = run(
      settle('total', '18,000'),
      settle('subtotal', '18,000'),
      () => ({ type: 'remove_row', row: 1 }),
      approve,
    );
    const items = correctionsOf('test-0001', state).filter((line) =>
      line.field.startsWith('line_items.1.'),
    );
    expect(items.map((line) => [line.field, line.before, line.after])).toEqual([
      ['line_items.1.name', 'Fried Rice', null],
      ['line_items.1.qty', '1', null],
      ['line_items.1.price', '27,500', null],
    ]);
  });
});

test('undoing everything always gives back the document as it was read', () => {
  const keys = subject.fields.map((field) => field.key);
  const step = fc.oneof(
    fc.record({
      kind: fc.constant('settle' as const),
      key: fc.constantFrom(...keys),
      value: fc.option(fc.integer({ min: 0, max: 99_999 }).map(String), { nil: null }),
    }),
    fc.record({ kind: fc.constant('add' as const) }),
    fc.record({ kind: fc.constant('remove' as const), row: fc.nat(4) }),
    fc.record({ kind: fc.constant('undo' as const) }),
  );

  fc.assert(
    fc.property(fc.array(step, { maxLength: 25 }), (steps) => {
      const events: ReviewEvent[] = [];
      const attempt = (change: ReviewChange): void => {
        if (refuse(replay(subject, events), change) === null) events.push(event(change));
      };
      for (const action of steps) {
        const state = replay(subject, events);
        if (action.kind === 'settle') attempt(settle(action.key, action.value)(state));
        if (action.kind === 'add') attempt({ type: 'add_row', row: state.nextRow });
        if (action.kind === 'remove') attempt({ type: 'remove_row', row: action.row });
        if (action.kind === 'undo') attempt(undoLast(state));
      }
      const count = events.length;
      while (replay(subject, events).undoable.length > 0) attempt(undoLast(replay(subject, events)));

      const end = replay(subject, events);
      expect(end.fields).toEqual(subject.fields);
      expect(end.settled.size).toBe(0);
      expect(events.length).toBeGreaterThanOrEqual(count);
    }),
  );
});
