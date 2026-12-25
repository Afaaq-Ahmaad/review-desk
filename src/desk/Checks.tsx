'use client';

import type { CheckResult } from '@/core/checks';
import styles from './Checks.module.css';
import { Mark } from './Marks';

interface ChecksProps {
  checks: CheckResult[];
  /** Reasons from the producer that are neither a field nor a check. */
  remarks: string[];
  go(check: CheckResult): void;
}

/** The sums, as sentences. They change while the person types. */
export function Checks({ checks, remarks, go }: ChecksProps) {
  if (checks.length === 0 && remarks.length === 0) return null;
  const order = (check: CheckResult): number => (check.ok === false ? 0 : check.ok === null ? 1 : 2);
  const sorted = [...checks].sort((a, b) => order(a) - order(b));
  return (
    <ul className={styles.checks} aria-label="Checks">
      {sorted.map((check) => (
        <li key={check.id} data-state={check.ok === false ? 'fails' : undefined}>
          <Mark
            kind={check.ok === null ? 'quiet' : check.ok ? 'done' : 'fails'}
            words={check.ok === null ? 'Not checked.' : check.ok ? 'Works.' : 'Fails.'}
          />
          {check.ok === false && check.fields.length > 0 ? (
            <button type="button" onClick={() => go(check)}>
              {check.words}
            </button>
          ) : (
            <span>{check.words}</span>
          )}
          {!check.live && <small>as the readers reported it</small>}
        </li>
      ))}
      {remarks.map((remark) => (
        <li key={remark}>
          <Mark kind="quiet" />
          <span>{remark}</span>
        </li>
      ))}
    </ul>
  );
}
