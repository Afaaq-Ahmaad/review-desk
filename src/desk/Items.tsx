'use client';

import { ITEM_PARTS, type Field } from '@/core/fields';
import type { ReviewState } from '@/core/review';
import styles from './Items.module.css';
import { Value, type Editing, type ValueActions } from './Value';

interface ItemsProps {
  state: ReviewState;
  cursor: string;
  editing: Editing | null;
  actions: ValueActions;
  /** Keys that a failed check reads, to show where to look. */
  suspects: ReadonlySet<string>;
}

export function Items({ state, cursor, editing, actions, suspects }: ItemsProps) {
  const rows = new Map<number, Field[]>();
  for (const field of state.fields) {
    if (field.row !== null) rows.set(field.row, [...(rows.get(field.row) ?? []), field]);
  }
  if (rows.size === 0) return null;

  return (
    <table className={styles.items}>
      <caption className="hidden-text">Items</caption>
      <thead>
        <tr>
          <td />
          <th scope="col">Item</th>
          <th scope="col">Quantity</th>
          <th scope="col">Price</th>
        </tr>
      </thead>
      <tbody>
        {[...rows].map(([row, fields]) => (
          <tr
            key={row}
            className={styles.line}
            data-current={fields.some((field) => field.key === cursor) || undefined}
          >
            <td className={`data ${styles.number}`}>{row + 1}</td>
            {ITEM_PARTS.map((part) => {
              const field = fields.find((candidate) => candidate.part === part);
              if (!field) return <td key={part} />;
              return (
                <td
                  key={part}
                  className={styles[part]}
                  data-suspect={(part === 'price' && suspects.has(field.key)) || undefined}
                >
                  <Value
                    field={field}
                    state={state}
                    isCurrent={field.key === cursor}
                    editing={editing}
                    actions={actions}
                  />
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
