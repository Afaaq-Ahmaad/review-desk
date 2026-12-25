'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { httpApi } from './api';
import { deskIsLeft } from './leaving';
import { Outbox, type OutboxStatus } from './outbox';
import { SaveState } from './SaveState';

/** The queue listens for this, because what was sent changes the queue. */
export const SENT = 'review-desk:sent';

/**
 * Sends changes that were still on their way when the review screen was closed. It is on every
 * page but the review screen, which does this itself. Silent when there is nothing to send.
 */
export function Unsent() {
  const isOnDesk = usePathname().startsWith('/review');
  const [status, setStatus] = useState<OutboxStatus | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => {
    if (isOnDesk) return;
    const outbox = new Outbox({
      storage: localStorage,
      send: httpApi.send,
      onSaved: () => window.dispatchEvent(new Event(SENT)),
      onRefused: (docId, _, words) => setRefusal(`${docId} was not saved as you left it. ${words}`),
      // Stays in the storage, and the review screen shows it.
      onLost: () => {},
    });
    const unsubscribe = outbox.subscribe(() => setStatus(outbox.getStatus()));
    const send = (): void => void outbox.flush();
    void deskIsLeft().then(send);
    window.addEventListener('online', send);
    return () => {
      unsubscribe();
      window.removeEventListener('online', send);
      setStatus(null);
    };
  }, [isOnDesk]);

  if (refusal) return <span role="alert">{refusal}</span>;
  return status && status.pending > 0 ? <SaveState status={status} /> : null;
}
