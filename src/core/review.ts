import { runChecks, type CheckResult, type ReportedCheck } from './checks';
import type { Extraction, Vote } from './extraction';
import {
  emptyToNull,
  fieldsOf,
  isInDoubt,
  ITEM_PARTS,
  itemField,
  itemKey,
  labelFor,
  parseItemKey,
  problemWith,
  type Field,
} from './fields';

/**
 * The state of a review is never stored. It is replayed from the extraction and the list of
 * events, by the same function in the browser (to show a change at once) and on the server (to
 * decide whether to accept it). Undo adds an event; nothing is ever taken out of the list.
 */

/** How a value was settled. Kept with the event, and turned into the exported reason. */
export type Via =
  | { how: 'accepted' }
  | { how: 'reader'; reader: string }
  | { how: 'typed' }
  | { how: 'absent' }
  | { how: 'second_opinion'; model: string };

interface EventBase {
  /** Made by the client. Sending the same event twice has no second effect. */
  id: string;
  at: string;
  by: string;
}

export type ReviewEvent = EventBase &
  (
    | { type: 'settle'; field: string; before: string | null; after: string | null; via: Via }
    | { type: 'add_row'; row: number }
    | { type: 'remove_row'; row: number }
    | { type: 'undo'; target: string }
    | { type: 'approve'; failedChecks: string[] }
    | { type: 'reopen'; target: string }
  );

type WithoutBase<T> = T extends unknown ? Omit<T, keyof EventBase> : never;
/** What a client may ask for, before it gets an id, a time and a name. */
export type ReviewChange = WithoutBase<ReviewEvent>;

export interface Settled {
  value: string | null;
  action: 'confirmed' | 'corrected';
  via: Via;
  by: string;
  at: string;
  eventId: string;
}

export interface Subject {
  fields: Field[];
  checks: ReportedCheck[];
}

export interface ReviewState {
  subject: Subject;
  /** Fields in screen order, with rows that a person added and without rows they removed. */
  fields: Field[];
  settled: ReadonlyMap<string, Settled>;
  removedRows: ReadonlyMap<number, { by: string; at: string }>;
  approval: { by: string; at: string; eventId: string; failedChecks: string[] } | null;
  /** Changes that can still be undone, oldest first. */
  undoable: ReviewEvent[];
  nextRow: number;
}

export function subjectOf(extraction: Extraction): Subject {
  return {
    fields: fieldsOf(extraction),
    checks: extraction.checks.map(({ id, ok, detail }) => ({ id, ok, detail })),
  };
}

export function replay(subject: Subject, events: readonly ReviewEvent[]): ReviewState {
  const undone = undoneEvents(events);
  const settled = new Map<string, Settled>();
  const removedRows = new Map<number, { by: string; at: string }>();
  const added: Field[] = [];
  const undoable: ReviewEvent[] = [];
  let approval: ReviewState['approval'] = null;
  const originalRows = subject.fields.reduce((top, field) => Math.max(top, (field.row ?? -1) + 1), 0);
  let nextRow = originalRows;

  const originals = new Map(subject.fields.map((field) => [field.key, field]));

  for (const event of events) {
    if (event.type === 'add_row') nextRow = Math.max(nextRow, event.row + 1);
    if (undone.has(event.id)) continue;
    switch (event.type) {
      case 'settle': {
        const read = originals.get(event.field)?.read ?? null;
        settled.set(event.field, {
          value: event.after,
          action: event.after === read ? 'confirmed' : 'corrected',
          via: event.via,
          by: event.by,
          at: event.at,
          eventId: event.id,
        });
        undoable.push(event);
        break;
      }
      case 'add_row':
        added.push(...ITEM_PARTS.map((part) => itemField(event.row, part, null)));
        undoable.push(event);
        break;
      case 'remove_row':
        removedRows.set(event.row, { by: event.by, at: event.at });
        undoable.push(event);
        break;
      case 'approve':
        approval = {
          by: event.by,
          at: event.at,
          eventId: event.id,
          failedChecks: event.failedChecks,
        };
        break;
      case 'reopen':
        approval = null;
        break;
      case 'undo':
        break;
    }
  }

  const fields = [...subject.fields, ...added].filter(
    (field) => field.row === null || !removedRows.has(field.row),
  );
  return { subject, fields, settled, removedRows, approval, undoable, nextRow };
}

/** An undo can itself be undone, so the list is read from the newest event to the oldest. */
function undoneEvents(events: readonly ReviewEvent[]): ReadonlySet<string> {
  const undone = new Set<string>();
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] as ReviewEvent;
    if (event.type === 'undo' && !undone.has(event.id)) undone.add(event.target);
  }
  return undone;
}

export function valueOf(state: ReviewState, key: string): string | null {
  const settled = state.settled.get(key);
  if (settled) return settled.value;
  return state.fields.find((field) => field.key === key)?.read ?? null;
}

/** The current value of every field. `typing` is the text in the open editor, not saved yet. */
export function valuesOf(
  state: ReviewState,
  typing?: { field: string; text: string } | null,
): Map<string, string | null> {
  const values = new Map<string, string | null>();
  for (const field of state.fields) {
    const settled = state.settled.get(field.key);
    values.set(field.key, settled ? settled.value : field.read);
  }
  if (typing && values.has(typing.field)) values.set(typing.field, emptyToNull(typing.text));
  return values;
}

export function checksOf(
  state: ReviewState,
  typing?: { field: string; text: string } | null,
): CheckResult[] {
  return runChecks(state.subject.checks, valuesOf(state, typing), state.fields);
}

/** Readers disagreed or found nothing, and no person has decided yet. */
export function isOpen(state: ReviewState, field: Field): boolean {
  return isInDoubt(field) && !state.settled.has(field.key);
}

export function openFields(state: ReviewState): Field[] {
  return state.fields.filter((field) => isOpen(state, field));
}

/**
 * Why a change cannot be made, in plain words, or null when it can. The browser asks before it
 * shows the change, and the server asks again before it stores it.
 */
export function refuse(state: ReviewState, change: ReviewChange): string | null {
  if (change.type === 'reopen') {
    if (!state.approval) return 'This document is not approved, so there is no approval to undo.';
    if (state.approval.eventId !== change.target) return 'This approval was already undone.';
    return null;
  }
  if (state.approval) return 'This document is approved. Undo the approval to change it.';

  switch (change.type) {
    case 'settle': {
      const field = state.fields.find((candidate) => candidate.key === change.field);
      if (!field) return `There is no field "${change.field}" in this document.`;
      if (change.after !== emptyToNull(change.after)) return 'The value has spaces around it.';
      return problemWith(field.kind, change.after);
    }
    case 'add_row':
      return change.row === state.nextRow ? null : `The next item row is ${state.nextRow}.`;
    case 'remove_row':
      return state.fields.some((field) => field.row === change.row)
        ? null
        : `There is no item ${change.row + 1}.`;
    case 'undo':
      return state.undoable.some((event) => event.id === change.target)
        ? null
        : 'That change was already undone.';
    case 'approve': {
      const open = openFields(state);
      if (open.length > 0) {
        return `${listLabels(open)} ${open.length === 1 ? 'needs' : 'need'} a decision first.`;
      }
      const failing = checksOf(state).filter((check) => check.ok === false && check.live);
      const unseen = failing.filter((check) => !change.failedChecks.includes(check.id));
      return unseen.length > 0 ? (unseen[0] as CheckResult).words : null;
    }
  }
}

function listLabels(fields: readonly Field[]): string {
  const labels = fields.map((field) => field.label);
  if (labels.length <= 3) return labels.join(labels.length === 2 ? ' and ' : ', ');
  return `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more`;
}

/** What a settle event would look like for this value, with the current value as `before`. */
export function settleChange(
  state: ReviewState,
  key: string,
  after: string | null,
  via: Via,
): ReviewChange {
  return { type: 'settle', field: key, before: valueOf(state, key), after: emptyToNull(after), via };
}

/** One sentence for the history list. */
export function describeEvent(event: ReviewEvent, events: readonly ReviewEvent[]): string {
  switch (event.type) {
    case 'settle': {
      const label = labelFor(event.field);
      return event.before === event.after ? `Confirmed ${label}` : `Corrected ${label}`;
    }
    case 'add_row':
      return `Added item ${event.row + 1}`;
    case 'remove_row':
      return `Removed item ${event.row + 1}`;
    case 'undo': {
      const target = events.find((candidate) => candidate.id === event.target);
      return target ? `Undid: ${lowerFirst(describeEvent(target, events))}` : 'Undid a change';
    }
    case 'approve':
      return event.failedChecks.length > 0 ? 'Approved with a failed check' : 'Approved';
    case 'reopen':
      return 'Undid the approval';
  }
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

export function readersOf(fields: readonly Field[]): string[] {
  const readers: string[] = [];
  for (const field of fields) {
    for (const vote of field.votes) if (!readers.includes(vote.reader)) readers.push(vote.reader);
  }
  return readers;
}

export function voteOf(field: Field, reader: string): Vote | undefined {
  return field.votes.find((vote) => vote.reader === reader);
}

export { itemKey, parseItemKey };
