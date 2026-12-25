'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import buttons from './Button.module.css';
import { pickReviewer } from './pick-reviewer';
import styles from './ReviewerName.module.css';

/** Who is reviewing, and a way to change it. */
export function ReviewerName({ reviewer }: { reviewer: string }) {
  const router = useRouter();
  const [isOpen, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function save(form: FormData): Promise<void> {
    const words = await pickReviewer(String(form.get('name') ?? ''));
    setProblem(words);
    if (words === null) {
      setOpen(false);
      router.refresh();
    }
  }

  if (!isOpen) {
    return (
      <button type="button" className={buttons.quiet} onClick={() => setOpen(true)}>
        <span className="hidden-text">Reviewing as </span>
        {reviewer}
      </button>
    );
  }
  return (
    <form action={save} className={styles.form}>
      <input
        name="name"
        aria-label="Your name"
        aria-describedby={problem ? 'name-problem' : undefined}
        defaultValue={reviewer}
        maxLength={40}
        autoComplete="off"
        // The person just asked for this field, so the focus belongs in it.
        ref={(input) => input?.select()}
        onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
      />
      <button type="submit" className={buttons.button}>
        Save
      </button>
      {problem && (
        <p id="name-problem" role="alert" className={styles.problem}>
          {problem}
        </p>
      )}
    </form>
  );
}
