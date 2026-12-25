'use client';

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type Ref,
} from 'react';
import type { Box } from '@/core/extraction';
import buttons from '@/ui/Button.module.css';
import { Key } from '@/ui/Key';
import styles from './ImagePane.module.css';
import { useSize, type Size } from './use-size';
import { fitBox, fitPage, keepInside, reveal, zoomAt, type View } from './view';

export interface ImagePaneHandle {
  zoom(factor: number): void;
  fit(): void;
  toggleField(): void;
}

interface ImagePaneProps {
  url: string;
  image: Size;
  alt: string;
  /** The place of the current field, if the reader gave one. */
  box: Box | null;
  boxLabel: string;
  ref: Ref<ImagePaneHandle>;
}

type Mode = 'page' | 'field' | 'free';

/** The document. Drag or scroll to move, pinch or Ctrl and scroll to zoom. */
export function ImagePane({ url, image, alt, box, boxLabel, ref }: ImagePaneProps) {
  const pane = useRef<HTMLDivElement>(null);
  const size = useSize(pane);
  const [mode, setMode] = useState<Mode>('page');
  const [view, setView] = useState<View | null>(null);
  // Movement by keyboard glides so that the eye can follow; movement by hand does not lag.
  const [isGliding, setGliding] = useState(false);

  useLayoutEffect(() => {
    if (!size) return;
    setGliding(true);
    if (mode === 'page') setView(fitPage(size, image));
    else if (mode === 'field' && box) setView(fitBox(size, image, box));
    else if (box) setView((before) => before && reveal(before, size, image, box));
    else setView((before) => before && keepInside(before, size, image));
  }, [size, image, box, mode]);

  const change = useCallback(
    (glide: boolean, next: (view: View, size: Size) => View) => {
      if (!size) return;
      setGliding(glide);
      setMode('free');
      setView((before) => before && next(before, size));
    },
    [size],
  );

  const zoom = useCallback(
    (factor: number) =>
      change(true, (before, room) =>
        zoomAt(before, factor, room.width / 2, room.height / 2, room, image),
      ),
    [change, image],
  );

  useImperativeHandle(
    ref,
    () => ({
      zoom,
      fit: () => setMode('page'),
      toggleField: () => setMode((before) => (before === 'field' ? 'page' : 'field')),
    }),
    [zoom],
  );

  useEffect(() => {
    const element = pane.current;
    if (!element) return;
    // React listens to wheel passively, and then the page would zoom as well.
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const frame = element.getBoundingClientRect();
      const isZoom = event.ctrlKey || event.metaKey;
      change(false, (before, room) =>
        isZoom
          ? zoomAt(
              before,
              Math.exp(-event.deltaY * 0.01),
              event.clientX - frame.left,
              event.clientY - frame.top,
              room,
              image,
            )
          : keepInside(
              { ...before, x: before.x - event.deltaX, y: before.y - event.deltaY },
              room,
              image,
            ),
      );
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [change, image]);

  const fingers = useRef(new Map<number, { x: number; y: number }>());

  function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>): void {
    const before = fingers.current.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    fingers.current.set(event.pointerId, now);

    if (!other) {
      change(false, (last, room) =>
        keepInside({ ...last, x: last.x + now.x - before.x, y: last.y + now.y - before.y }, room, image),
      );
      return;
    }
    const apart = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
      Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    const frame = event.currentTarget.getBoundingClientRect();
    const factor = apart(now, other) / apart(before, other);
    const middleX = (now.x + other.x) / 2 - frame.left;
    const middleY = (now.y + other.y) / 2 - frame.top;
    change(false, (last, room) => zoomAt(last, factor, middleX, middleY, room, image));
  }

  function onPointerEnd(event: PointerEvent<HTMLDivElement>): void {
    fingers.current.delete(event.pointerId);
  }

  return (
    <section className={styles.pane} aria-label="Picture of the document">
      <div
        ref={pane}
        className={styles.stage}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {view && (
          <div
            className={isGliding ? styles.glide : styles.still}
            style={{
              width: image.width,
              height: image.height,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            }}
          >
            {/* The picture has its own zoom, and its bytes must stay as the reader saw them. */}
            <img src={url} width={image.width} height={image.height} alt={alt} draggable={false} />
            {box && (
              <div
                className={styles.box}
                data-testid="field-box"
                aria-hidden="true"
                style={{
                  left: `${box[0] * 100}%`,
                  top: `${box[1] * 100}%`,
                  width: `${box[2] * 100}%`,
                  height: `${box[3] * 100}%`,
                  // The line keeps its width on the screen at every zoom.
                  outlineWidth: 2 / view.scale,
                  outlineOffset: 3 / view.scale,
                }}
              />
            )}
          </div>
        )}
      </div>
      <div className={styles.controls} role="group" aria-label="Zoom">
        <button type="button" className={buttons.quiet} onClick={() => zoom(1 / 1.4)} aria-label="Zoom out">
          −
        </button>
        <span className={`data ${styles.percent}`}>{view ? Math.round(view.scale * 100) : 100}%</span>
        <button type="button" className={buttons.quiet} onClick={() => zoom(1.4)} aria-label="Zoom in">
          +
        </button>
        <button
          type="button"
          className={buttons.quiet}
          aria-pressed={mode === 'page'}
          onClick={() => setMode('page')}
        >
          Page <Key>0</Key>
        </button>
        <button
          type="button"
          className={buttons.quiet}
          aria-pressed={mode === 'field'}
          disabled={!box}
          aria-label={box ? `Field F: zoom to ${boxLabel}` : 'Field F: zoom to the field'}
          onClick={() => setMode((before) => (before === 'field' ? 'page' : 'field'))}
        >
          Field <Key>F</Key>
        </button>
      </div>
    </section>
  );
}
