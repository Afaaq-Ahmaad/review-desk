'use client';

import { markDifferences } from '@/core/diff';
import { isInDoubt, sameMeaning, type Field } from '@/core/fields';
import { isOpen, valueOf, voteOf, type ReviewState } from '@/core/review';
import { Key } from '@/ui/Key';
import styles from './Ledger.module.css';
import { Mark } from './Marks';
import { Value, type Editing, type ValueActions } from './Value';

interface LedgerProps {
  state: ReviewState;
  readers: string[];
  cursor: string;
  editing: Editing | null;
  actions: ValueActions;
  pick(key: string, reader: number): void;
}

/**
 * One line for each field, one column for each reader. Where the readers agree there is only a
 * ditto mark; where they differ it shows every reading, with the characters that differ marked.
 */
export function Ledger({ state, readers, cursor, editing, actions, pick }: LedgerProps) {
  const fields = state.fields.filter((field) => field.row === null);
  return (
    <table className={styles.ledger} style={{ '--readers': readers.length }}>
      <caption className="hidden-text">Fields, and what each reader said</caption>
      <thead>
        <tr>
          <td />
          <th scope="col">Field</th>
          <th scope="col">Value</th>
          {readers.map((reader) => (
            <th scope="col" key={reader} className={styles.reader}>
              {reader}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {fields.map((field) => {
          const isCurrent = field.key === cursor;
          const open = isOpen(state, field);
          const isSettled = state.settled.has(field.key);
          return (
            <tr
              key={field.key}
              className={styles.line}
              data-current={isCurrent || undefined}
              data-open={open || undefined}
              data-disputed={isInDoubt(field) || undefined}
              data-absent={(field.status === 'absent' && !isSettled) || undefined}
            >
              <td className={styles.mark}>
                {(isSettled || open) && <Mark kind={isSettled ? 'done' : 'open'} />}
              </td>
              <th scope="row" className={styles.label}>
                {field.label}
              </th>
              <td className={styles.value}>
                <Value
                  field={field}
                  state={state}
                  isCurrent={isCurrent}
                  editing={editing}
                  actions={actions}
                />
              </td>
              {readers.map((reader, index) => (
                <td key={reader} className={styles.vote}>
                  <Reading
                    field={field}
                    reader={reader}
                    index={index}
                    shown={valueOf(state, field.key)}
                    isCurrent={isCurrent}
                    onPick={() => pick(field.key, index)}
                  />
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

interface ReadingProps {
  field: Field;
  reader: string;
  index: number;
  shown: string | null;
  isCurrent: boolean;
  onPick(): void;
}

function Reading({ field, reader, index, shown, isCurrent, onPick }: ReadingProps) {
  const vote = voteOf(field, reader);
  if (!vote) return <span className={styles.silent}>no answer</span>;

  if (!isInDoubt(field) && sameMeaning(field.kind, vote.value, shown)) {
    return (
      <span className={styles.same}>
        <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true">
          <path d="M2.5 1v5M6.5 1v5" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        <span className="hidden-text">{reader} read the same</span>
      </span>
    );
  }
  const isSame = sameMeaning(field.kind, vote.value, shown);
  return (
    <button
      type="button"
      className={`data ${styles.reading}`}
      data-same={isSame || undefined}
      tabIndex={isCurrent ? 0 : -1}
      aria-keyshortcuts={isCurrent ? String(index + 1) : undefined}
      onClick={onPick}
    >
      <span className="hidden-text">
        Take {reader}: {vote.value ?? 'nothing found'}
      </span>
      {isCurrent && <Key>{String(index + 1)}</Key>}
      <span aria-hidden="true" className={styles.characters}>
        {vote.value === null ? (
          <i>nothing</i>
        ) : (
          markDifferences(vote.value, shown ?? '').map((run, position) =>
            run.differs && shown !== null ? (
              <em key={position}>{run.text}</em>
            ) : (
              <span key={position}>{run.text}</span>
            ),
          )
        )}
      </span>
      <span aria-hidden="true" className={styles.by}>
        {reader}
      </span>
    </button>
  );
}
