/**
 * Leaving the desk sends the last changes and gives the documents back, which takes a moment
 * longer than showing the queue. The queue waits for this before it asks for a fresh list.
 */
let leaving: Promise<unknown> = Promise.resolve();

export function rememberLeaving(work: Promise<unknown>): void {
  leaving = work;
}

export function deskIsLeft(): Promise<unknown> {
  return leaving;
}
