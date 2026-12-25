import type { OutboxStatus } from './outbox';
import styles from './SaveState.module.css';

/** Whether the server has everything. Quiet while it does. */
export function SaveState({ status }: { status: OutboxStatus }) {
  if (!status.isOffline) {
    return (
      <span className={styles.saved} data-pending={status.pending > 0 || undefined}>
        {status.pending > 0 ? 'Saving' : 'Saved'}
      </span>
    );
  }
  const changes = status.pending === 1 ? '1 change is' : `${status.pending} changes are`;
  return (
    <span className={styles.offline} role="status">
      No connection. {changes} kept here and will be sent.
    </span>
  );
}
