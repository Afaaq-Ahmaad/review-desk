'use client';

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { labelFor, parseItemKey } from '@/core/fields';
import {
  checksOf,
  isOpen,
  openFields,
  readersOf,
  settleChange,
  valueOf,
  type ReviewState,
  type Via,
} from '@/core/review';
import buttons from '@/ui/Button.module.css';
import { Key } from '@/ui/Key';
import { Checks } from './Checks';
import styles from './DocumentReview.module.css';
import { keepDraft, readDraft } from './drafts';
import { ImagePane, type ImagePaneHandle } from './ImagePane';
import { Items } from './Items';
import { Ledger } from './Ledger';
import { Loupe } from './Loupe';
import { APPROVE, move, nextStop, type Cursor } from './navigation';
import { SaveState } from './SaveState';
import { SecondOpinion } from './SecondOpinion';
import type { DeskSession, DeskSnapshot, OpenDocument } from './session';
import { commandFor, type Command } from './shortcuts';
import { valueId, type Editing, type ValueActions } from './Value';

interface DocumentReviewProps {
  open: OpenDocument;
  desk: DeskSnapshot;
  session: DeskSession;
  singleKeys: boolean;
  onHelp(): void;
  onQueue(): void;
}

const APPROVE_ID = 'approve-button';

/** One document: the picture, what was read, and the keys to decide about it. */
export function DocumentReview(props: DocumentReviewProps) {
  const { open, desk, session, singleKeys, onHelp, onQueue } = props;
  const { state, document: source } = open;
  const { docId } = source;

  const [editing, setEditing] = useState<Editing | null>(() => restoredDraft(docId, state));
  const [cursor, setCursor] = useState<Cursor>(() => editing?.field ?? nextStop(state, null));
  /** Failed checks that the person was shown when they first pressed approve. */
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const picture = useRef<ImagePaneHandle>(null);

  const readers = useMemo(() => readersOf(state.subject.fields), [state.subject]);
  const checks = checksOf(state, editing);
  const failing = checks.filter((check) => check.ok === false && check.live);
  const suspects = new Set(failing.flatMap((check) => check.fields));
  const field = state.fields.find((candidate) => candidate.key === cursor) ?? null;
  const open_ = openFields(state);
  const isWarned = acknowledged.length > 0 && failing.length > 0;

  // The focus is always on the current value, for the eye and for a screen reader alike.
  useLayoutEffect(() => {
    if (editing) return;
    const target = document.getElementById(cursor === APPROVE ? APPROVE_ID : valueId(cursor));
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [cursor, editing]);

  /** After a change the state is new, and the props still show the old one. */
  function freshState(): ReviewState {
    return session.getSnapshot().current?.state ?? state;
  }

  function goTo(next: Cursor): void {
    setCursor(next);
    setMessage(null);
  }

  function openEditor(key: string, text?: string): void {
    setCursor(key);
    setMessage(null);
    setEditing({ field: key, text: text ?? valueOf(freshState(), key) ?? '', problem: null });
  }

  function closeEditor(): void {
    setEditing(null);
    keepDraft(docId, null);
  }

  function settle(key: string, value: string | null, via: Via): string | null {
    const refusal = session.change(settleChange(state, key, value, via));
    if (refusal === null) setAcknowledged([]);
    return refusal;
  }

  /** Settles a value and moves on. Says why, when it cannot. */
  function decide(key: string, value: string | null, via: Via): void {
    const refusal = settle(key, value, via);
    if (refusal !== null) return setMessage(refusal);
    goTo(nextStop(freshState(), key));
  }

  function accept(): void {
    if (cursor === APPROVE) return approve();
    if (!field) return;
    if (state.settled.has(field.key)) return goTo(nextStop(state, field.key));
    const value = valueOf(state, field.key);
    decide(field.key, value, { how: value === null ? 'absent' : 'accepted' });
  }

  function pick(key: string, index: number): void {
    const reader = readers[index];
    const target = state.fields.find((candidate) => candidate.key === key);
    if (!reader || !target) return;
    const vote = target.votes.find((candidate) => candidate.reader === reader);
    if (!vote) {
      return setMessage(
        target.votes.length > 0
          ? `${reader} gave no answer for ${target.label}.`
          : 'The readers did not vote on items. Press E to type.',
      );
    }
    decide(key, vote.value, { how: 'reader', reader });
  }

  function secondOpinion(): void {
    if (!field || !source.canAsk.includes(field.key)) return;
    const { key } = field;
    const opinion = source.opinions.find((one) => one.field === key);
    if (!opinion) {
      setMessage(null);
      void session.askSecondOpinion(key).then((problem) => problem && setMessage(problem));
    } else if (opinion.readable) {
      decide(key, opinion.value, { how: 'second_opinion', model: opinion.model });
    } else {
      setMessage(`${opinion.model} could not read it either.`);
    }
  }

  function approve(): void {
    const first = open_[0];
    if (first) {
      goTo(first.key);
      setMessage(`${first.label} needs a decision first.`);
      return;
    }
    const ids = failing.map((check) => check.id);
    if (ids.some((id) => !acknowledged.includes(id))) {
      setAcknowledged(ids);
      setCursor(APPROVE);
      return;
    }
    const refusal = session.approve(ids);
    if (refusal !== null) setMessage(refusal);
  }

  function undo(): void {
    const before = state.undoable.at(-1);
    const undone = session.undo();
    setAcknowledged([]);
    if (undone === null) return setMessage('There is nothing to undo.');
    if (undone !== 'change' || !before) return;
    const key =
      before.type === 'settle'
        ? before.field
        : before.type === 'remove_row'
          ? `line_items.${before.row}.name`
          : null;
    setCursor(key ?? nextStop(freshState(), null));
    setMessage('Undone.');
  }

  function addItem(): void {
    const row = state.nextRow;
    const refusal = session.change({ type: 'add_row', row });
    if (refusal !== null) return setMessage(refusal);
    openEditor(`line_items.${row}.name`, '');
  }

  function removeItem(): void {
    if (field?.row == null) {
      return setMessage('Delete removes an item. For a field that is not there, press X.');
    }
    const next = move(state, field.key, 'down');
    const refusal = session.change({ type: 'remove_row', row: field.row });
    if (refusal !== null) return setMessage(refusal);
    setAcknowledged([]);
    setCursor(next);
    setMessage(`Item ${field.row + 1} removed. U brings it back.`);
  }

  const actions: ValueActions = {
    select: goTo,
    edit: openEditor,
    type(text) {
      if (!editing) return;
      setEditing({ ...editing, text, problem: null });
      keepDraft(docId, { field: editing.field, text });
    },
    cancel: closeEditor,
    commit(then) {
      if (!editing) return;
      const { field: key, text } = editing;
      const value = text.trim() === '' ? null : text.trim();
      const isUnchanged = value === valueOf(state, key);
      // Only Enter on an unchanged value is a decision. Passing through is not.
      if (!isUnchanged || then === 'next') {
        const problem = isUnchanged && state.settled.has(key) ? null : settle(key, value, viaOf(value, isUnchanged));
        if (problem !== null) return setEditing({ ...editing, problem });
      }
      closeEditor();
      const after = freshState();
      const item = parseItemKey(key);
      const isNewRow = item !== null && item.row >= state.subject.fields.reduce((top, one) => Math.max(top, (one.row ?? -1) + 1), 0);
      if (then === 'next' && isNewRow && item.part !== 'price') {
        return openEditor(move(after, key, 'right'));
      }
      if (then === 'next') goTo(nextStop(after, key));
      else if (then !== 'stay') goTo(move(after, key, then));
    },
  };

  function run(command: Command): void {
    if (typeof command === 'object') return field ? pick(field.key, command.pick) : undefined;
    switch (command) {
      case 'next':
        return goTo(move(state, cursor, 'down'));
      case 'previous':
        return goTo(move(state, cursor, 'up'));
      case 'left':
        return goTo(move(state, cursor, 'left'));
      case 'right':
        return goTo(move(state, cursor, 'right'));
      case 'next-open':
        return goTo(nextStop(state, cursor === APPROVE ? null : cursor));
      case 'accept':
        return accept();
      case 'edit':
        return field ? openEditor(field.key) : undefined;
      case 'absent':
        return field ? decide(field.key, null, { how: 'absent' }) : undefined;
      case 'second-opinion':
        return secondOpinion();
      case 'undo':
        return undo();
      case 'approve':
        return approve();
      case 'skip':
        return session.skip();
      case 'add-item':
        return addItem();
      case 'remove-item':
        return removeItem();
      case 'zoom-in':
        return picture.current?.zoom(1.4);
      case 'zoom-out':
        return picture.current?.zoom(1 / 1.4);
      case 'fit':
        return picture.current?.fit();
      case 'zoom-field':
        return picture.current?.toggleField();
      case 'help':
        return onHelp();
      case 'queue':
        return onQueue();
    }
  }

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (target?.closest('input, textarea, select, [contenteditable]')) return;

    const command = commandFor(event, singleKeys);
    if (command === null) return;
    // Enter on some other button or link belongs to that button or link.
    const isOurs = target?.id === APPROVE_ID || target?.hasAttribute('data-field');
    if (command === 'accept' && !isOurs && target?.closest('button, a')) return;

    event.preventDefault();
    // A key that is held down may move, but never decide.
    const mayRepeat = ['next', 'previous', 'left', 'right', 'zoom-in', 'zoom-out'];
    if (event.repeat && !(typeof command === 'string' && mayRepeat.includes(command))) return;
    run(command);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => onKeyDown(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const undecided = open_.length;
  const whatIsLeft =
    undecided > 0
      ? `${undecided} ${undecided === 1 ? 'value needs' : 'values need'} a decision.`
      : failing.length > 0
        ? `Nothing is open, but ${failing.length === 1 ? 'one check fails' : `${failing.length} checks fail`}.`
        : 'Ready to approve.';
  const justApproved =
    desk.lastApproved && state.undoable.length === 0 ? `${desk.lastApproved} approved, U takes it back. ` : '';
  const words =
    message ??
    (isWarned
      ? `${failing.length === 1 ? 'One check still fails' : `${failing.length} checks still fail`}. Approve again if the document really says so.`
      : justApproved + whatIsLeft);

  const remarks = source.reasons
    .filter((reason) => reason.kind === 'producer')
    .map((reason) => `${reason.label}: ${reason.words}`);

  return (
    <main className={styles.desk}>
      <ImagePane
        key={source.image.url}
        ref={picture}
        url={source.image.url}
        image={source.image}
        alt={`Scan of ${docId}`}
        box={field?.box ?? null}
        boxLabel={field?.label ?? ''}
      />
      <section className={styles.side} aria-label="What was read">
        <header className={styles.head}>
          <h1 className="data">{docId}</h1>
          <span className={styles.source}>
            {[source.source.dataset, source.source.license].filter(Boolean).join(', ')}
          </span>
          <button type="button" className={buttons.quiet} onClick={onHelp}>
            Keys <Key>?</Key>
          </button>
        </header>
        <Loupe
          url={source.image.url}
          image={source.image}
          box={field?.box ?? null}
          label={field ? labelFor(field.key) : null}
        />
        {source.canAsk.length > 0 && (
          <SecondOpinion
            field={field && source.canAsk.includes(field.key) ? field : null}
            opinion={source.opinions.find((one) => one.field === cursor) ?? null}
            shown={field ? valueOf(state, field.key) : null}
            isAsking={desk.asking?.docId === docId && desk.asking.field === cursor}
            isBusy={desk.asking !== null}
            isIdle={cursor === APPROVE}
            onPress={secondOpinion}
          />
        )}
        <div className={styles.scroll}>
          <Ledger
            state={state}
            readers={readers}
            cursor={cursor}
            editing={editing}
            actions={actions}
            pick={pick}
          />
          <Items
            state={state}
            cursor={cursor}
            editing={editing}
            actions={actions}
            suspects={suspects}
          />
          <div className={styles.itemActions}>
            <button type="button" className={buttons.quiet} onClick={addItem}>
              Add an item <Key>I</Key>
            </button>
          </div>
          <Checks
            checks={checks}
            remarks={remarks}
            go={(check) => {
              const key = check.fields.find((candidate) =>
                state.fields.some((one) => one.key === candidate && !isOpen(state, one)),
              );
              if (key) goTo(key);
            }}
          />
        </div>
        <footer className={styles.foot}>
          <p className={styles.message} role="status" data-warned={isWarned || undefined}>
            {words}
          </p>
          <SaveState status={desk.outbox} />
          <div className={styles.actions}>
            <button type="button" className={buttons.quiet} onClick={undo}>
              Undo <Key>U</Key>
            </button>
            <button type="button" className={buttons.quiet} onClick={() => session.skip()}>
              Skip <Key>S</Key>
            </button>
            <button
              type="button"
              id={APPROVE_ID}
              className={undecided === 0 && (failing.length === 0 || isWarned) ? buttons.primary : buttons.button}
              onClick={approve}
            >
              {isWarned ? 'Approve anyway' : 'Approve'} <Key>A</Key>
            </button>
          </div>
        </footer>
      </section>
    </main>
  );
}

function viaOf(value: string | null, isUnchanged: boolean): Via {
  if (value === null) return { how: 'absent' };
  return { how: isUnchanged ? 'accepted' : 'typed' };
}

function restoredDraft(docId: string, state: ReviewState): Editing | null {
  const draft = readDraft(docId);
  const isStillThere = state.fields.some((field) => field.key === draft?.field);
  return draft && isStillThere && !state.approval ? { ...draft, problem: null } : null;
}
