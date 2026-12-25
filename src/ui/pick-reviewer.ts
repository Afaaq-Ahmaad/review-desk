/** Stores the name in this browser. Returns what is wrong with it, or null. */
export async function pickReviewer(name: string): Promise<string | null> {
  try {
    const response = await fetch('/api/reviewer', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (response.ok) return null;
    return ((await response.json()) as { error: string }).error;
  } catch {
    return 'The server cannot be reached.';
  }
}
