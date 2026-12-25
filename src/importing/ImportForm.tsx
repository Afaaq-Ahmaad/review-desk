'use client';

import Link from 'next/link';
import { useRef, useState, type DragEvent } from 'react';
import type { ImportLine } from '@/server/import';
import buttons from '@/ui/Button.module.css';
import { filesFromDrop, type NamedFile } from './dropped-files';
import styles from './ImportForm.module.css';

type State =
  | { phase: 'ready' }
  | { phase: 'sending'; count: number }
  | { phase: 'done'; report: ImportLine[] }
  | { phase: 'failed'; words: string };

const OUTCOME: Record<ImportLine['outcome'], string> = {
  queued: 'In the queue',
  passed: 'Passed without a person',
  replaced: 'Replaced',
  unchanged: 'Already here',
  rejected: 'Rejected',
};

export function ImportForm() {
  const [state, setState] = useState<State>({ phase: 'ready' });
  const [isOver, setOver] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  const single = useRef<HTMLInputElement>(null);

  async function send(files: NamedFile[]): Promise<void> {
    if (!files.some((file) => file.name.toLowerCase().endsWith('.json'))) {
      setState({ phase: 'failed', words: 'There is no .json file among these. Choose the JSON files together with their images.' });
      return;
    }
    setState({ phase: 'sending', count: files.length });
    const form = new FormData();
    for (const { name, file } of files) form.append(name, file);
    try {
      const response = await fetch('/api/import', { method: 'POST', body: form });
      const body = (await response.json()) as { report?: ImportLine[]; error?: string };
      if (body.report) setState({ phase: 'done', report: body.report });
      else setState({ phase: 'failed', words: body.error ?? `The server answered ${response.status}.` });
    } catch {
      setState({ phase: 'failed', words: 'The server does not answer. Nothing was imported.' });
    }
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    setOver(false);
    void filesFromDrop(event.dataTransfer).then(send);
  }

  const chosen = (list: FileList | null): NamedFile[] =>
    [...(list ?? [])].map((file) => ({ name: file.webkitRelativePath || file.name, file }));

  return (
    <>
      <div
        className={styles.drop}
        data-over={isOver || undefined}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <p>Drop a folder here, or</p>
        <button type="button" className={buttons.primary} onClick={() => folder.current?.click()}>
          Choose a folder
        </button>
        <button type="button" className={buttons.button} onClick={() => single.current?.click()}>
          Choose files
        </button>
        <input
          ref={folder}
          type="file"
          hidden
          aria-label="Folder to import"
          // Not in the types of React, and in every browser.
          {...{ webkitdirectory: '' }}
          onChange={(event) => void send(chosen(event.target.files))}
        />
        <input
          ref={single}
          type="file"
          hidden
          multiple
          accept=".json,.png,.jpg,.jpeg,.webp"
          aria-label="Files to import"
          onChange={(event) => void send(chosen(event.target.files))}
        />
      </div>
      <div aria-live="polite">
        {state.phase === 'sending' && <p>Reading {state.count} files.</p>}
        {state.phase === 'failed' && <p className={styles.failed}>{state.words}</p>}
        {state.phase === 'done' && <Report report={state.report} />}
      </div>
    </>
  );
}

function Report({ report }: { report: ImportLine[] }) {
  const rejected = report.filter((line) => line.outcome === 'rejected').length;
  // What needs work comes first.
  const sorted = [...report].sort(
    (a, b) => Number(b.outcome === 'rejected') - Number(a.outcome === 'rejected'),
  );
  return (
    <section className={styles.report}>
      <h2>
        {report.length - rejected} of {report.length} documents imported
      </h2>
      <ul>
        {sorted.map((line) => (
          <li key={line.file} data-rejected={line.outcome === 'rejected' || undefined}>
            <span className="data">{line.docId ?? line.file}</span>
            <b>{OUTCOME[line.outcome]}</b>
            {line.notes.length > 0 && (
              <ul>
                {line.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <Link className={buttons.button} href="/">
        Go to the queue
      </Link>
    </section>
  );
}
