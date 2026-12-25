'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { labelFor } from '@/core/fields';
import buttons from '@/ui/Button.module.css';
import { httpApi } from './api';
import { DocumentReview } from './DocumentReview';
import { rememberLeaving } from './leaving';
import styles from './ReviewDesk.module.css';
import { DeskSession, type Blocked } from './session';
import { ShortcutSheet } from './ShortcutSheet';

const SINGLE_KEYS = 'review-desk:single-keys';

interface ReviewDeskProps {
  reviewer: string;
  /** Null opens the most useful document. */
  docId: string | null;
}

/** The review screen. It stays on the page while documents come and go. */
export function ReviewDesk({ reviewer, docId }: ReviewDeskProps) {
  // The session needs the browser's storage, so it is made after the page has loaded.
  const [session, setSession] = useState<DeskSession | null>(null);
  useEffect(() => {
    const made = new DeskSession({ reviewer, api: httpApi, storage: localStorage });
    // Development mounts everything twice; the timer keeps the first try from claiming anything.
    const timer = setTimeout(() => {
      setSession(made);
      void made.start(docId);
    });
    const onOnline = (): void => made.connectionIsBack();
    window.addEventListener('online', onOnline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      rememberLeaving(made.stop());
    };
  }, [reviewer, docId]);

  return session ? <Desk session={session} /> : <Waiting words="Opening" />;
}

function Desk({ session }: { session: DeskSession }) {
  const router = useRouter();
  const desk = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [isHelpOpen, setHelpOpen] = useState(false);
  const [singleKeys, setSingleKeys] = useState(() => localStorage.getItem(SINGLE_KEYS) !== 'off');
  const current = desk.current;
  const currentId = current?.document.docId;

  useEffect(() => {
    if (!currentId) return;
    // One entry in the history for the whole sitting, so that Back leads to the queue.
    window.history.replaceState(null, '', `/review/${encodeURIComponent(currentId)}`);
    document.title = `${currentId} · review-desk`;
  }, [currentId]);

  function chooseSingleKeys(on: boolean): void {
    setSingleKeys(on);
    localStorage.setItem(SINGLE_KEYS, on ? 'on' : 'off');
  }

  return (
    <>
      {desk.outbox.lost.map((work) => (
        <div key={work.docId} role="alert" className={styles.lost}>
          <p>
            <b>{work.docId}</b> went to {work.by ?? 'somebody else'} before these changes arrived, so
            they were not saved:{' '}
            {work.events
              .flatMap((event) =>
                event.type === 'settle'
                  ? [`${labelFor(event.field)} ${event.after ?? 'not on the document'}`]
                  : [],
              )
              .join(', ') || 'an approval'}
            .
          </p>
          <button type="button" className={buttons.button} onClick={() => session.dismissLost(work.docId)}>
            I have seen this
          </button>
        </div>
      ))}
      {desk.notice && (
        <p role="alert" className={styles.notice}>
          {desk.notice}
        </p>
      )}

      {desk.phase === 'reviewing' && current && (
        <DocumentReview
          key={currentId}
          open={current}
          desk={desk}
          session={session}
          singleKeys={singleKeys}
          onHelp={() => setHelpOpen(true)}
          onQueue={() => router.push('/')}
        />
      )}
      {desk.phase === 'opening' && <Waiting words="Opening the next document" />}
      {desk.phase === 'empty' && (
        <Panel title="Nothing is waiting.">
          <p>
            {desk.approvedCount > 0
              ? `You approved ${desk.approvedCount} ${desk.approvedCount === 1 ? 'document' : 'documents'} in this sitting.`
              : 'Every document has a decision, or somebody else has it open.'}
          </p>
          <p className={styles.links}>
            {desk.lastApproved && (
              <button type="button" className={buttons.button} onClick={() => session.undo()}>
                Take back {desk.lastApproved}
              </button>
            )}
            <Link className={buttons.button} href="/">
              Queue
            </Link>
            <Link className={buttons.primary} href="/corrections">
              See the corrections
            </Link>
          </p>
        </Panel>
      )}
      {desk.phase === 'blocked' && desk.blocked && <BlockedPanel blocked={desk.blocked} />}

      {isHelpOpen && (
        <ShortcutSheet
          onClose={() => setHelpOpen(false)}
          hasSecondOpinion={(current?.document.canAsk.length ?? 0) > 0}
          singleKeys={singleKeys}
          setSingleKeys={chooseSingleKeys}
        />
      )}
    </>
  );
}

function BlockedPanel({ blocked }: { blocked: Blocked }) {
  const { docId } = blocked;
  const history = `/documents/${encodeURIComponent(docId)}`;
  const text = {
    held: 'Two people never work on the same document. It comes back to the queue if they leave it.',
    approved: 'Its history shows who decided what, and lets you undo the approval.',
    passed: 'The system that read it was sure enough, so it never came to the queue.',
    unknown: 'It may have been imported under another name.',
  }[blocked.why];
  const title = {
    held: `${blocked.why === 'held' ? blocked.by : ''} has ${docId} open.`,
    approved: `${docId} is already approved.`,
    passed: `${docId} went through without a person.`,
    unknown: `There is no document ${docId}.`,
  }[blocked.why];
  return (
    <Panel title={title}>
      <p>{text}</p>
      <p className={styles.links}>
        {blocked.why !== 'unknown' && (
          <Link className={buttons.button} href={history}>
            History
          </Link>
        )}
        <Link className={buttons.primary} href="/review">
          Next document
        </Link>
      </p>
    </Panel>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className={styles.panel}>
      <h1>{title}</h1>
      {children}
    </main>
  );
}

function Waiting({ words }: { words: string }) {
  return (
    <main className={styles.waiting} aria-busy="true">
      <p>{words}</p>
    </main>
  );
}
