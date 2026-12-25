export type Command =
  | 'next'
  | 'previous'
  | 'left'
  | 'right'
  | 'next-open'
  | 'accept'
  | 'edit'
  | 'absent'
  | 'second-opinion'
  | 'undo'
  | 'approve'
  | 'skip'
  | 'add-item'
  | 'remove-item'
  | 'zoom-in'
  | 'zoom-out'
  | 'fit'
  | 'zoom-field'
  | 'help'
  | 'queue'
  | { pick: number };

export interface Shortcut {
  keys: string[];
  does: string;
  /** Only there when somebody has set a key for a model. */
  needsModel?: true;
}

/** The sheet that `?` opens. A test checks that every key in here does what it says. */
export const SHEET: { title: string; shortcuts: Shortcut[] }[] = [
  {
    title: 'Decide',
    shortcuts: [
      { keys: ['Enter'], does: 'Accept the value and go to the next open one' },
      { keys: ['1', '2', '3'], does: 'Take the value of that reader' },
      { keys: ['E'], does: 'Type the value' },
      { keys: ['X'], does: 'Not on the document' },
      { keys: ['O'], does: 'Ask a model for a second opinion, then take its answer', needsModel: true },
      { keys: ['U'], does: 'Undo. With nothing left to undo here, take back the last approval' },
    ],
  },
  {
    title: 'Move',
    shortcuts: [
      { keys: ['↓', '↑'], does: 'Next and previous value (also J and K)' },
      { keys: ['←', '→'], does: 'Name, quantity and price of an item' },
      { keys: ['N'], does: 'Next value that needs a decision' },
    ],
  },
  {
    title: 'Finish',
    shortcuts: [
      { keys: ['A'], does: 'Approve and open the next document' },
      { keys: ['S'], does: 'Skip: leave it for later or for somebody else' },
      { keys: ['Q'], does: 'Back to the queue' },
    ],
  },
  {
    title: 'Items',
    shortcuts: [
      { keys: ['I'], does: 'Add an item that is missing' },
      { keys: ['Delete'], does: 'Remove an item that is not on the document' },
    ],
  },
  {
    title: 'Picture',
    shortcuts: [
      { keys: ['F'], does: 'Zoom to the current field, and back' },
      { keys: ['+', '-'], does: 'Zoom in and out' },
      { keys: ['0'], does: 'Whole page' },
    ],
  },
];

type Keystroke = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

const LETTERS: Record<string, Command> = {
  j: 'next',
  k: 'previous',
  n: 'next-open',
  e: 'edit',
  x: 'absent',
  o: 'second-opinion',
  u: 'undo',
  a: 'approve',
  s: 'skip',
  i: 'add-item',
  f: 'zoom-field',
  q: 'queue',
  '+': 'zoom-in',
  '=': 'zoom-in',
  '-': 'zoom-out',
  '0': 'fit',
};

const NAMED: Record<string, Command> = {
  ArrowDown: 'next',
  ArrowUp: 'previous',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'accept',
  F2: 'edit',
  Delete: 'remove-item',
  Backspace: 'remove-item',
};

/**
 * The command for a key, or null to leave the key to the browser. `singleKeys` is off for people
 * who use speech input, where a stray word would press letters (WCAG 2.1.4).
 */
export function commandFor(event: Keystroke, singleKeys: boolean): Command | null {
  const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
    if (event.key.toLowerCase() === 'z') return 'undo';
    if (event.key === 'Enter') return 'approve';
  }
  if (hasModifier) return null;
  const named = NAMED[event.key];
  if (named) return named;
  if (event.key === '?') return 'help';
  if (!singleKeys) return null;
  if (/^[1-9]$/.test(event.key)) return { pick: Number(event.key) - 1 };
  return LETTERS[event.key.toLowerCase()] ?? null;
}
