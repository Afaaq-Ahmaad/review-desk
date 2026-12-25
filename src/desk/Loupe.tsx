'use client';

import { useRef } from 'react';
import type { Box } from '@/core/extraction';
import styles from './Loupe.module.css';
import { useSize, type Size } from './use-size';
import { loupe } from './view';

interface LoupeProps {
  url: string;
  image: Size;
  box: Box | null;
  label: string | null;
}

/** The printed value of the current field, enlarged, right above the readings of it. */
export function Loupe({ url, image, box, label }: LoupeProps) {
  const strip = useRef<HTMLDivElement>(null);
  const size = useSize(strip);
  const view = size && box ? loupe(size, image, box) : null;
  return (
    <div ref={strip} className={styles.loupe}>
      {view && box && (
        <div
          className={styles.sheet}
          style={{
            width: image.width,
            height: image.height,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          }}
        >
          <img src={url} width={image.width} height={image.height} alt="" draggable={false} />
          <div
            className={styles.box}
            style={{
              left: `${box[0] * 100}%`,
              top: `${box[1] * 100}%`,
              width: `${box[2] * 100}%`,
              height: `${box[3] * 100}%`,
              outlineWidth: 2 / view.scale,
              outlineOffset: 4 / view.scale,
            }}
          />
        </div>
      )}
      {!box && label && (
        <p className={styles.words}>The readers gave no place for {label}. Look at the whole page.</p>
      )}
      {!label && <p className={styles.words}>Every value has a decision.</p>}
    </div>
  );
}
