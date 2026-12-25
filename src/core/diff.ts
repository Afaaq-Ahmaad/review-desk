/** A run of characters that is the same as in the other text, or not. */
export interface Run {
  text: string;
  differs: boolean;
}

/**
 * Marks the characters of `text` that are not in `other`, so that 46,500 beside 45,500 shows
 * its 6. Texts of the same length are compared place by place, because that is how a person
 * compares two amounts. Otherwise a character was added or lost, and the longest common
 * subsequence finds where.
 */
export function markDifferences(text: string, other: string): Run[] {
  const a = [...text];
  const b = [...other];
  if (a.length === b.length) return collect(a.map((letter, index) => [letter, letter !== b[index]]));

  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  const at = (i: number, j: number): number => lengths[i]?.[j] ?? 0;

  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const row = lengths[i] as Uint16Array;
      row[j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }

  let j = 0;
  return collect(
    a.map((letter, i) => {
      while (j < b.length && letter !== b[j] && at(i, j + 1) >= at(i + 1, j)) j += 1;
      const same = j < b.length && letter === b[j];
      if (same) j += 1;
      return [letter, !same];
    }),
  );
}

function collect(letters: [string, boolean][]): Run[] {
  const runs: Run[] = [];
  for (const [letter, differs] of letters) {
    const last = runs.at(-1);
    if (last && last.differs === differs) last.text += letter;
    else runs.push({ text: letter, differs });
  }
  return runs;
}
