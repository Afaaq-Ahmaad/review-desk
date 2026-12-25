import { describe, expect, test } from 'vitest';
import { commandFor, SHEET } from '@/desk/shortcuts';

const press = (key: string, modifiers: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers });

describe('the sheet', () => {
  const names: Record<string, string> = { '↓': 'ArrowDown', '↑': 'ArrowUp', '←': 'ArrowLeft', '→': 'ArrowRight' };
  const keys = SHEET.flatMap((group) => group.shortcuts.flatMap((shortcut) => shortcut.keys));

  test.each(keys)('%s does something', (key) => {
    expect(commandFor(press(names[key] ?? key), true)).not.toBeNull();
  });

  test('names no key twice', () => {
    expect(new Set(keys).size).toBe(keys.length);
  });
});

test('keys that belong to the browser stay with the browser', () => {
  expect(commandFor(press('a', { metaKey: true }), true)).toBeNull();
  expect(commandFor(press('f', { ctrlKey: true }), true)).toBeNull();
  expect(commandFor(press('Tab'), true)).toBeNull();
});

test('with single letters off, only keys that no word contains are left', () => {
  expect(commandFor(press('a'), false)).toBeNull();
  expect(commandFor(press('2'), false)).toBeNull();
  expect(commandFor(press('Enter'), false)).toBe('accept');
  expect(commandFor(press('z', { ctrlKey: true }), false)).toBe('undo');
  expect(commandFor(press('Enter', { metaKey: true }), false)).toBe('approve');
});
