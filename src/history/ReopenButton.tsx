'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ClaimResult } from '@/server/documents';
import buttons from '@/ui/Button.module.css';

/** Puts a finished document back on the desk of the person who asks. */
export function ReopenButton({ docId, label }: { docId: string; label: string }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const path = encodeURIComponent(docId);

  async function reopen(): Promise<void> {
    try {
      const response = await fetch(`/api/documents/${path}/reopen`, { method: 'POST' });
      const result = (await response.json()) as ClaimResult;
      if (response.ok && result.ok) return router.push(`/review/${path}`);
      setProblem('Somebody changed this document in the meantime. Load the page again.');
    } catch {
      setProblem('The server does not answer. Nothing was changed.');
    }
  }
  return (
    <>
      <button type="button" className={buttons.button} onClick={() => void reopen()}>
        {label}
      </button>
      {problem && <span role="alert"> {problem}</span>}
    </>
  );
}
