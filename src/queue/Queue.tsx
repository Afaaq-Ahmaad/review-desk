'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { labelFor } from '@/core/fields';
import type { Reason } from '@/core/priority';
import { deskIsLeft } from '@/desk/leaving';
import { SENT } from '@/desk/Unsent';
import type { QueueRow, QueueView } from '@/server/queue';
import buttons from '@/ui/Button.module.css';
import { Glimpse } from '@/ui/Glimpse';
import { Key } from '@/ui/Key';
import { pickReviewer } from '@/ui/pick-reviewer';
import { formatMoment, shortDuration } from '@/ui/time';
import styles from './Queue.module.css';

export type Tab = 'waiting' | 'approved' | 'passed';

const REFRESH_MS = 5000;

interface QueueProps {
  initial: QueueView;
  reviewer: string | null;
  tab: Tab;
}

export function Queue({ initial, reviewer, tab }: QueueProps) {
  const queue = useLiveQueue(initial);
  const count = queue.waitingCount;
  return (
    <main className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>
            {count === 0
              ? 'Nothing is waiting'
              : `${count} ${count === 1 ? 'document needs' : 'documents need'} a person`}
          </h1>
          <p>The ones that matter most come first: doubt about a total, then sums that fail.</p>
        </div>
        {reviewer ? (
          <Link className={buttons.primary} href="/review" prefetch={false} id="start">
            Start reviewing <Key>Enter</Key>
          </Link>
        ) : (
          <NameForm />
        )}
      </header>

      <nav className={styles.tabs} aria-label="Documents">
        <TabLink tab="waiting" active={tab} label="Waiting" count={queue.waitingCount} />
        <TabLink tab="approved" active={tab} label="Approved" count={queue.finishedCount} />
        <TabLink tab="passed" active={tab} label="Passed without a person" count={queue.passedCount} />
      </nav>

      {tab === 'waiting' && <Waiting rows={queue.waiting} reviewer={reviewer} />}
      {tab === 'approved' && <Approved queue={queue} />}
      {tab === 'passed' && <Passed queue={queue} />}
      <Rest tab={tab} queue={queue} />
    </main>
  );
}

function useLiveQueue(initial: QueueView): QueueView {
  const [queue, setQueue] = useState(initial);
  useEffect(() => {
    const refresh = async (): Promise<void> => {
      if (document.hidden) return;
      try {
        const response = await fetch('/api/queue');
        if (response.ok) setQueue((await response.json()) as QueueView);
      } catch {
        // The list on the screen is a few seconds old. The next try will update it.
      }
    };
    void deskIsLeft().then(refresh);
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    const onSent = (): void => void refresh();
    window.addEventListener(SENT, onSent);
    return () => {
      clearInterval(timer);
      window.removeEventListener(SENT, onSent);
    };
  }, []);
  return queue;
}

function TabLink({ tab, active, label, count }: { tab: Tab; active: Tab; label: string; count: number }) {
  return (
    <Link
      href={tab === 'waiting' ? '/' : `/?show=${tab}`}
      aria-current={tab === active ? 'page' : undefined}
      scroll={false}
    >
      {label} <span className="data">{count}</span>
    </Link>
  );
}

/** Nobody has said who they are yet. One key is enough. */
function NameForm() {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // So that Enter alone begins. On a phone this would open the keyboard over the queue.
  useEffect(() => {
    if (!window.matchMedia('(hover: hover)').matches) return;
    input.current?.focus();
    input.current?.select();
  }, []);
  async function start(form: FormData): Promise<void> {
    const words = await pickReviewer(String(form.get('name') ?? ''));
    setProblem(words);
    if (words === null) {
      router.push('/review');
      router.refresh();
    }
  }
  return (
    <form action={start} className={styles.who}>
      <label htmlFor="who">Your name, for the record</label>
      <span>
        <input
          ref={input}
          id="who"
          name="name"
          defaultValue="reviewer-1"
          maxLength={40}
          autoComplete="off"
          aria-describedby={problem ? 'who-problem' : undefined}
        />
        <button type="submit" className={buttons.primary}>
          Start reviewing <Key>Enter</Key>
        </button>
      </span>
      {problem && (
        <p id="who-problem" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

function Waiting({ rows, reviewer }: { rows: QueueRow[]; reviewer: string | null }) {
  const router = useRouter();
  const list = useRef<HTMLOListElement>(null);

  /** Arrow keys walk through the list; the focused row is the selected one. */
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (event.metaKey || event.ctrlKey || event.altKey || target?.closest('input, dialog')) return;
    const links = [...(list.current?.querySelectorAll<HTMLElement>('a[data-row]') ?? [])];
    const at = links.findIndex((link) => link === document.activeElement);
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const next = at === -1 ? 0 : Math.min(Math.max(at + step, 0), links.length - 1);
      links[next]?.focus();
      links[next]?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && !target?.closest('a, button') && reviewer && rows.length > 0) {
      router.push('/review');
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => onKeyDown(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  if (rows.length === 0) {
    return (
      <p className={styles.none}>
        <Link href="/import">Import documents</Link> to fill the queue.
      </p>
    );
  }
  return (
    <ol ref={list} className={styles.rows}>
      {rows.map((row) => (
        <li key={row.docId} data-held={row.heldBy !== null || undefined}>
          <Link
            data-row
            className={styles.row}
            href={reviewer ? `/review/${encodeURIComponent(row.docId)}` : '/'}
            prefetch={false}
          >
            <Glimpse {...row.glimpse} />
            <span className={styles.why}>
              <Why reasons={row.reasons} />
            </span>
            <span className={`data ${styles.id}`}>{row.docId}</span>
            <span className={styles.state}>
              {row.heldBy
                ? `with ${row.heldBy === reviewer ? 'you' : row.heldBy}`
                : row.startedBy
                  ? `started by ${row.startedBy}`
                  : shortDuration(row.waitingSeconds)}
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function Why({ reasons }: { reasons: Reason[] }) {
  const [first, ...others] = reasons;
  if (!first) return <span>Sent to a person without a reason</span>;
  return (
    <>
      <span className={styles.first}>
        {first.kind === 'check' ? first.words : <><b>{first.label}</b> {first.words}</>}
      </span>
      {others.length > 0 && (
        <span className={styles.others}>
          {others
            .map((reason) => (reason.kind === 'check' ? shortCheck(reason) : `${reason.label} ${reason.words}`))
            .join(' · ')}
        </span>
      )}
    </>
  );
}

/** The first sentence is enough in a list. */
function shortCheck(reason: Reason): string {
  return reason.words.split('. ', 1)[0] ?? reason.words;
}

function Approved({ queue }: { queue: QueueView }) {
  if (queue.finished.length === 0) return <p className={styles.none}>Nothing is approved yet.</p>;
  return (
    <ol className={styles.rows}>
      {queue.finished.map((row) => (
        <li key={row.docId}>
          <Link className={styles.plain} href={`/documents/${encodeURIComponent(row.docId)}`} prefetch={false}>
            <span className={`data ${styles.id}`}>{row.docId}</span>
            <span>
              {row.corrected > 0 ? <b>{row.corrected} corrected</b> : 'nothing corrected'}
              {row.confirmed > 0 && `, ${row.confirmed} confirmed`}
            </span>
            <span className={styles.state}>
              {row.approvedBy}, {formatMoment(row.approvedAt)}
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

/** The server sends the first hundred of each list. */
function Rest({ tab, queue }: { tab: Tab; queue: QueueView }) {
  const [shown, all] = {
    waiting: [queue.waiting.length, queue.waitingCount],
    approved: [queue.finished.length, queue.finishedCount],
    passed: [queue.passed.length, queue.passedCount],
  }[tab] as [number, number];
  if (all <= shown) return null;
  return (
    <p className={styles.none}>
      The first {shown} of {all}.
    </p>
  );
}

function Passed({ queue }: { queue: QueueView }) {
  if (queue.passed.length === 0) return <p className={styles.none}>No document passed yet.</p>;
  return (
    <ol className={styles.rows}>
      {queue.passed.map((row) => (
        <li key={row.docId}>
          <Link className={styles.plain} href={`/documents/${encodeURIComponent(row.docId)}`} prefetch={false}>
            <span className={`data ${styles.id}`}>{row.docId}</span>
            <span>
              {row.differing.length > 0
                ? `readers differed on ${row.differing.map(labelFor).join(', ')}, and the producer was sure enough`
                : 'all readers agreed'}
            </span>
            <span className={styles.state}>run {row.runId}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}
