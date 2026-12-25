/** A run of characters that is the same as in the other text, or not. */
export interface Run {
  text: string;
  differs: boolean;
}

/**
 * Marks the characters of `text` that are not in `other`, so that 46,500 beside 45,500 shows
 * its 6. Longest common subsequence; values are short, so the plain table is fast enough.
 */
export function markDifferences(text: string, other: string): Run[] {
  const a = [...text];
  const b = [...other];
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  const at = (i: number, j: number): number => lengths[i]?.[j] ?? 0;

  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const row = lengths[i] as Uint16Array;
      row[j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }

  const runs: Run[] = [];
  let j = 0;
  for (let i = 0; i < a.length; i += 1) {
    while (j < b.length && a[i] !== b[j] && at(i, j + 1) >= at(i + 1, j)) j += 1;
    const same = j < b.length && a[i] === b[j];
    if (same) j += 1;
    const last = runs.at(-1);
    if (last && last.differs === !same) last.text += a[i];
    else runs.push({ text: a[i] as string, differs: !same });
  }
  return runs;
}
