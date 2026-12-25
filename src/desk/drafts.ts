/** The text in an open editor, kept in the browser so that a refresh does not lose it. */
export interface Draft {
  field: string;
  text: string;
}

const key = (docId: string): string => `review-desk:draft:${docId}`;

export function readDraft(docId: string): Draft | null {
  try {
    const stored = localStorage.getItem(key(docId));
    return stored ? (JSON.parse(stored) as Draft) : null;
  } catch {
    return null;
  }
}

export function keepDraft(docId: string, draft: Draft | null): void {
  if (draft) localStorage.setItem(key(docId), JSON.stringify(draft));
  else localStorage.removeItem(key(docId));
}
