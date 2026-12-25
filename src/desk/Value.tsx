'use client';

import { useId } from 'react';
import type { Field } from '@/core/fields';
import type { ReviewState } from '@/core/review';
import styles from './Value.module.css';

export interface Editing {
  field: string;
  text: string;
  /** What is wrong with the text, after an attempt to save it. */
  problem: string | null;
}

export interface ValueActions {
  select(key: string): void;
  edit(key: string): void;
  type(text: string): void;
  commit(then: 'next' | 'stay' | 'down' | 'up' | 'left' | 'right'): void;
  cancel(): void;
}

interface ValueProps {
  field: Field;
  state: ReviewState;
  isCurrent: boolean;
  editing: Editing | null;
  actions: ValueActions;
}

export const valueId = (key: string): string => `value-${key}`;

/** The value as it stands: what was read, or the correction with the old value struck out. */
export function Value({ field, state, isCurrent, editing, actions }: ValueProps) {
  if (editing?.field === field.key) {
    return <ValueInput field={field} editing={editing} actions={actions} />;
  }
  const settled = state.settled.get(field.key);
  const value = settled ? settled.value : field.read;
  const isCorrected = settled?.action === 'corrected';

  return (
    <button
      type="button"
      id={valueId(field.key)}
      data-field={field.key}
      className={`data ${styles.value}`}
      data-kind={field.kind}
      tabIndex={isCurrent ? 0 : -1}
      aria-current={isCurrent ? 'true' : undefined}
      onClick={() => (isCurrent ? actions.edit(field.key) : actions.select(field.key))}
    >
      <span className="hidden-text">{field.label}: </span>
      {isCorrected && field.read !== null && (
        <>
          <span className="hidden-text">was </span>
          <s className={styles.old}>{field.read}</s>
          <span className="hidden-text"> now </span>
        </>
      )}
      {value === null ? (
        <span className={styles.none}>
          {settled ? 'not on the document' : field.part ? 'empty' : 'not found'}
        </span>
      ) : (
        <span className={styles.now}>{value}</span>
      )}
    </button>
  );
}

function ValueInput({
  field,
  editing,
  actions,
}: {
  field: Field;
  editing: Editing;
  actions: ValueActions;
}) {
  const problemId = useId();
  return (
    <span className={styles.editor}>
      <input
        className={`data ${styles.input}`}
        data-kind={field.kind}
        aria-label={field.label}
        aria-invalid={editing.problem !== null}
        aria-describedby={editing.problem ? problemId : undefined}
        inputMode={field.kind === 'text' ? 'text' : 'decimal'}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={500}
        value={editing.text}
        ref={focusAndSelect}
        onChange={(event) => actions.type(event.target.value)}
        onKeyDown={(event) => {
          const isItem = field.part !== null;
          const forward = isItem ? 'right' : 'down';
          const back = isItem ? 'left' : 'up';
          const then = {
            Enter: 'next',
            Tab: event.shiftKey ? back : forward,
            ArrowDown: 'down',
            ArrowUp: 'up',
          }[event.key] as 'next' | 'down' | 'up' | 'left' | 'right' | undefined;
          if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
          if (then) {
            event.preventDefault();
            actions.commit(then);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            actions.cancel();
          }
        }}
        onBlur={(event) => {
          // Going to another window also takes the focus away. The text simply stays then.
          if (document.activeElement !== event.target) actions.commit('stay');
        }}
      />
      {editing.problem && (
        <span id={problemId} role="alert" className={styles.problem}>
          {editing.problem}
        </span>
      )}
    </span>
  );
}

function focusAndSelect(input: HTMLInputElement | null): void {
  if (!input || document.activeElement === input) return;
  input.focus();
  input.select();
}
