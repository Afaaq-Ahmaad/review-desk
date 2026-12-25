import styles from './Marks.module.css';

export type MarkKind = 'open' | 'done' | 'fails' | 'quiet';

const WORDS: Record<MarkKind, string> = {
  open: 'Needs a decision.',
  done: 'Decided.',
  fails: 'Fails.',
  quiet: '',
};

/** The state of a line. The shapes differ, so nothing depends on seeing the colour. */
export function Mark({ kind, words = WORDS[kind] }: { kind: MarkKind; words?: string }) {
  return (
    <span className={styles[kind]}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        {kind === 'open' && <circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" strokeWidth="2.5" />}
        {kind === 'done' && <path d="m2.5 7.5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" />}
        {kind === 'fails' && <path d="m3 3 8 8m0-8-8 8" fill="none" stroke="currentColor" strokeWidth="2" />}
        {kind === 'quiet' && <circle cx="7" cy="7" r="1.25" fill="currentColor" />}
      </svg>
      {words && <span className="hidden-text">{words} </span>}
    </span>
  );
}
