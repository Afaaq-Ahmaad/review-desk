import Link from 'next/link';
import { labelFor } from '@/core/fields';
import { describeEvent, type ReviewEvent } from '@/core/review';
import type { History, HistoryEntry } from '@/server/history';
import buttons from '@/ui/Button.module.css';
import { formatMoment } from '@/ui/time';
import styles from './DocumentHistory.module.css';
import { ReopenButton } from './ReopenButton';

export function DocumentHistory({ history, reviewer }: { history: History; reviewer: string | null }) {
  const { document, state, heldBy, traceId, entries } = history;
  const { docId, image, source, runId } = document;
  return (
    <main className={styles.page}>
      <div className={styles.record}>
        <h1 className="data">{docId}</h1>
        <p className={styles.lead}>
          {state === 'approved' && 'Approved. '}
          {state === 'passed' && 'Passed without a person: the system that read it was sure enough. '}
          {state === 'waiting' && (heldBy ? `${heldBy} has it open. ` : 'Waiting for a person. ')}
          Read in run {runId}
          {source.dataset && `, from ${source.dataset}`}
          {source.license && ` (${source.license})`}.
          {traceId && (
            <>
              {' '}
              Trace <span className="data">{traceId}</span>.
            </>
          )}
        </p>
        <p className={styles.actions}>
          {state === 'approved' && reviewer && <ReopenButton docId={docId} label="Undo the approval" />}
          {state === 'passed' && reviewer && <ReopenButton docId={docId} label="Review it anyway" />}
          {state === 'waiting' && (
            <Link className={buttons.button} href={`/review/${encodeURIComponent(docId)}`} prefetch={false}>
              Review
            </Link>
          )}
        </p>
        <h2>Everything that happened</h2>
        <div className={styles.scroll} tabIndex={0} role="region" aria-label="History">
          <table>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">What</th>
                <th scope="col">Before</th>
                <th scope="col">After</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className={styles.when}>
                    <time dateTime={entry.at}>{formatMoment(entry.at)}</time>
                  </td>
                  <td>{entry.by ?? 'import'}</td>
                  <td>{describe(entry, document.events)}</td>
                  <td className="data">{entry.type === 'settle' && (entry.before ?? 'nothing')}</td>
                  <td className="data">
                    {entry.type === 'settle' && (entry.after ?? 'nothing')}
                    {entry.type === 'second_opinion' && `read ${String(entry.detail['value'] ?? 'nothing')}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <img
        className={styles.picture}
        src={image.url}
        width={image.width}
        height={image.height}
        alt={`Scan of ${docId}`}
      />
    </main>
  );
}

function describe(entry: HistoryEntry, events: readonly ReviewEvent[]): string {
  const change = events.find((event) => event.id === entry.id);
  if (change) return describeEvent(change, events);
  switch (entry.type) {
    case 'imported':
      return `Imported ${String(entry.detail['file'] ?? '')}`;
    case 'claimed':
      return 'Opened';
    case 'released':
      return 'Put back in the queue';
    case 'skipped':
      return 'Skipped';
    case 'second_opinion':
      return `Asked ${String(entry.detail['model'])} about ${labelFor(entry.field ?? '')}`;
    default:
      return entry.type;
  }
}
