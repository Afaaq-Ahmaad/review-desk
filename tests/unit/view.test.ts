import { describe, expect, test } from 'vitest';
import type { Box } from '@/core/extraction';
import { fitBox, fitPage, loupe, reveal, zoomAt, type View } from '@/desk/view';

const pane = { width: 760, height: 800 };
const image = { width: 864, height: 1296 };
const box: Box = [0.6, 0.8, 0.2, 0.03];

/** Where the box is on the screen. */
function placed({ scale, x, y }: View): { left: number; top: number; right: number; bottom: number } {
  const left = x + box[0] * image.width * scale;
  const top = y + box[1] * image.height * scale;
  return { left, top, right: left + box[2] * image.width * scale, bottom: top + box[3] * image.height * scale };
}

test('the whole page fits, with the same room on both sides', () => {
  const view = fitPage(pane, image);
  expect(image.height * view.scale).toBeLessThanOrEqual(pane.height);
  expect(view.x).toBeCloseTo((pane.width - image.width * view.scale) / 2);
});

test('zooming keeps the point under the pointer in place', () => {
  const before = fitBox(pane, image, box);
  const at = { x: 300, y: 400 };
  const under = (view: View): number[] => [(at.x - view.x) / view.scale, (at.y - view.y) / view.scale];
  const after = zoomAt(before, 1.2, at.x, at.y, pane, image);
  expect(after.scale).toBeCloseTo(before.scale * 1.2);
  under(after).forEach((value, index) => expect(value).toBeCloseTo(under(before)[index] as number));
});

describe('the current field', () => {
  test('is in view after zooming to it', () => {
    const { left, top, right, bottom } = placed(fitBox(pane, image, box));
    expect(Math.min(left, top)).toBeGreaterThan(0);
    expect(right).toBeLessThan(pane.width);
    expect(bottom).toBeLessThan(pane.height);
  });

  test('moves the picture only when it is out of sight', () => {
    const near = fitBox(pane, image, box);
    expect(reveal(near, pane, image, box)).toEqual(near);
    const away = { ...near, y: 0 };
    const { top, bottom } = placed(reveal(away, pane, image, box));
    expect(top).toBeGreaterThan(0);
    expect(bottom).toBeLessThan(pane.height);
  });

  test('stands in the middle of the strip, or as near as the picture allows', () => {
    const strip = { width: 660, height: 104 };
    const { top, bottom, left, right } = placed(loupe(strip, image, box));
    expect((top + bottom) / 2).toBeCloseTo(strip.height / 2);
    expect(left).toBeGreaterThan(0);
    expect(right).toBeLessThan(strip.width);
  });
});
