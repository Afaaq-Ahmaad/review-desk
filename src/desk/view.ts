import type { Box } from '@/core/extraction';
import type { Size } from './use-size';

/** Where the picture is in its pane: scaled by `scale`, then moved by x and y pixels. */
export interface View {
  scale: number;
  x: number;
  y: number;
}

const MARGIN = 16;
const MAX_SCALE = 6;
/** Room that has to stay around the current field before the picture moves by itself. */
const COMFORT = 56;

export function fitPage(pane: Size, image: Size): View {
  const scale = Math.min(
    (pane.width - 2 * MARGIN) / image.width,
    (pane.height - 2 * MARGIN) / image.height,
    2,
  );
  return centre(pane, image, scale);
}

function centre(pane: Size, image: Size, scale: number): View {
  return {
    scale,
    x: (pane.width - image.width * scale) / 2,
    y: (pane.height - image.height * scale) / 2,
  };
}

/** Close enough to read one field, with its surroundings still in view. */
export function fitBox(pane: Size, image: Size, box: Box): View {
  const [x, y, w, h] = box;
  const fit = fitPage(pane, image).scale;
  const wanted = Math.min(
    (pane.width * 0.42) / (w * image.width),
    (pane.height * 0.16) / (h * image.height),
  );
  const scale = clamp(wanted, fit, MAX_SCALE);
  const view = {
    scale,
    x: pane.width / 2 - (x + w / 2) * image.width * scale,
    y: pane.height / 2 - (y + h / 2) * image.height * scale,
  };
  return keepInside(view, pane, image);
}

/** Zooms so that the point under (atX, atY) stays where it is. */
export function zoomAt(
  view: View,
  factor: number,
  atX: number,
  atY: number,
  pane: Size,
  image: Size,
): View {
  const smallest = Math.min(fitPage(pane, image).scale, 1);
  const scale = clamp(view.scale * factor, smallest, MAX_SCALE);
  const ratio = scale / view.scale;
  const moved = { scale, x: atX - (atX - view.x) * ratio, y: atY - (atY - view.y) * ratio };
  return keepInside(moved, pane, image);
}

/** A picture smaller than the pane is centred; a larger one always covers it. */
export function keepInside(view: View, pane: Size, image: Size): View {
  const along = (offset: number, room: number, length: number): number =>
    length <= room - 2 * MARGIN
      ? (room - length) / 2
      : clamp(offset, room - length - MARGIN, MARGIN);
  return {
    scale: view.scale,
    x: along(view.x, pane.width, image.width * view.scale),
    y: along(view.y, pane.height, image.height * view.scale),
  };
}

/** Moves the picture only as far as needed to have the box in view. Never changes the zoom. */
export function reveal(view: View, pane: Size, image: Size, box: Box): View {
  const [x, y, w, h] = box;
  const along = (offset: number, start: number, length: number, room: number): number => {
    const from = offset + start;
    const to = from + length;
    if (from >= COMFORT && to <= room - COMFORT) return offset;
    return room / 2 - (start + length / 2);
  };
  const width = image.width * view.scale;
  const height = image.height * view.scale;
  const moved = {
    scale: view.scale,
    x: along(view.x, x * width, w * width, pane.width),
    y: along(view.y, y * height, h * height, pane.height),
  };
  return keepInside(moved, pane, image);
}

/** The strip beside the fields: one field, as large as it can be read well. */
export function loupe(strip: Size, image: Size, box: Box): View {
  const [x, y, w, h] = box;
  const scale = Math.min(
    (strip.height * 0.5) / (h * image.height),
    (strip.width * 0.62) / (w * image.width),
    MAX_SCALE,
  );
  // The picture fills the strip where it is large enough, so the field may sit off the middle.
  const left = strip.width / 2 - (x + w / 2) * image.width * scale;
  const slack = strip.width - image.width * scale;
  return {
    scale,
    x: slack < 0 ? clamp(left, slack, 0) : slack / 2,
    y: strip.height / 2 - (y + h / 2) * image.height * scale,
  };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
