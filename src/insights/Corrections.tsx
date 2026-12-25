import Link from 'next/link';
import type { Insights, Share } from '@/server/insights';
import buttons from '@/ui/Button.module.css';
import { Glimpse } from '@/ui/Glimpse';
import { formatMoment } from '@/ui/time';
import styles from './Corrections.module.css';
import { RatePerDay } from './RatePerDay';

export function Corrections({ insights }: { insights: Insights }) {
  const { changed, documents, readers, fields, days, latest, sources, scriptedReviewers } = insights;
  if (changed.of === 0) {
    return (
      <main className={styles.page}>
        <h1>No corrections yet</h1>
        <p className={styles.lead}>
          They appear here once a document is approved. <Link href="/">Go to the queue.</Link>
        </p>
      </main>
    );
  }
  return (
    <main className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>
            People changed {changed.wrong} of {changed.of} values they decided on
          </h1>
          <p className={styles.lead}>
            {documents} approved {documents === 1 ? 'document' : 'documents'}, from{' '}
            {sources.map((source) => `${source.dataset} (${source.documents})`).join(' and ')}.
            {scriptedReviewers.length > 0 &&
              ` The decisions of ${scriptedReviewers.join(' and ')} came with the demo: a script made them, on drawn receipts.`}
          </p>
        </div>
        <a className={buttons.primary} href="/api/export" download="corrections.jsonl">
          Download as JSON Lines
        </a>
      </header>

      <section aria-labelledby="readers-title">
        <h2 id="readers-title">Which reader is wrong, and where</h2>
        <p className={styles.note}>
          Only values that a person decided on are counted. Those are the difficult ones, so every
          reader looks worse here than it is over all documents.
        </p>
        <div className={styles.scroll} tabIndex={0} role="region" aria-label="Errors by field and reader">
          <table className={styles.matrix}>
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Changed by a person</th>
                {readers.map((reader) => (
                  <th scope="col" key={reader} className={styles.reader}>
                    {reader} wrong
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fields.map((row) => (
                <tr key={row.field}>
                  <th scope="row">{row.label}</th>
                  <ShareCell share={row.changed} />
                  {readers.map((reader) => (
                    <ShareCell key={reader} share={row.byReader[reader]} />
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">All fields</th>
                <ShareCell share={changed} />
                {readers.map((reader) => (
                  <ShareCell key={reader} share={insights.allFields[reader]} />
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section aria-labelledby="days-title">
        <h2 id="days-title">Share of decisions that changed a value, by day</h2>
        <RatePerDay days={days} />
      </section>

      <section aria-labelledby="latest-title">
        <h2 id="latest-title">Latest corrections</h2>
        <ol className={styles.latest}>
          {latest.map((row) => (
            <li key={`${row.docId} ${row.field}`}>
              <Glimpse {...row.glimpse} />
              <span className={styles.what}>
                <span>{row.label}</span>
                <span className="data">
                  <s>{row.before ?? 'not found'}</s> {row.after ?? 'not on the document'}
                </span>
              </span>
              <span className={styles.how}>
                {row.reason}
                <br />
                {row.by}, {formatMoment(row.at)}
              </span>
              <Link className="data" href={`/documents/${encodeURIComponent(row.docId)}`} prefetch={false}>
                {row.docId}
              </Link>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

function ShareCell({ share }: { share: Share | undefined }) {
  if (!share || share.of === 0) return <td className={styles.none}>none</td>;
  const percent = (share.wrong / share.of) * 100;
  return (
    <td>
      <span className={styles.share}>
        <span className="data">
          {share.wrong}
          <small> of {share.of}</small>
        </span>
        <span className={styles.track} aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </span>
      </span>
    </td>
  );
}
