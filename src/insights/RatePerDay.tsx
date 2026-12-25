'use client';

import { useRef, useState } from 'react';
import type { DayInsight } from '@/server/insights';
import { formatDay } from '@/ui/time';
import { useSize } from '@/desk/use-size';
import styles from './RatePerDay.module.css';

const HEIGHT = 190;
const TOP = 10;
const BOTTOM = 40;
const LEFT = 40;
const MAX_BAR = 26;
const GRID = [0, 50, 100];

/**
 * The share of decisions that changed a value, one column for each day. The number of decisions
 * stands below each column, because a share of two says less than a share of twenty.
 */
export function RatePerDay({ days }: { days: DayInsight[] }) {
  const frame = useRef<HTMLDivElement>(null);
  const width = useSize(frame)?.width ?? 0;
  const [active, setActive] = useState<number | null>(null);

  const plot = HEIGHT - TOP - BOTTOM;
  const step = days.length > 0 ? (width - LEFT) / days.length : 0;
  const bar = Math.min(MAX_BAR, step - 2);
  const y = (percent: number): number => TOP + plot * (1 - percent / 100);
  const everyNth = Math.max(1, Math.ceil(46 / Math.max(step, 1)));
  const shown = active === null ? null : days[active];

  return (
    <figure className={styles.figure}>
      <div ref={frame} className={styles.frame} onPointerLeave={() => setActive(null)}>
        {width > 0 && (
          <svg width={width} height={HEIGHT} aria-hidden="true">
            {GRID.map((percent) => (
              <g key={percent}>
                <line x1={LEFT} x2={width} y1={y(percent)} y2={y(percent)} className={styles.grid} />
                <text x={LEFT - 8} y={y(percent) + 4} textAnchor="end">
                  {percent}%
                </text>
              </g>
            ))}
            {days.map(({ day, changed }, index) => {
              const middle = LEFT + step * (index + 0.5);
              const percent = percentOf(changed);
              const height = (plot * percent) / 100;
              return (
                <g key={day} data-active={index === active || undefined} className={styles.day}>
                  <rect
                    x={LEFT + step * index}
                    y={0}
                    width={step}
                    height={HEIGHT}
                    className={styles.target}
                    onPointerEnter={() => setActive(index)}
                  />
                  <path d={column(middle - bar / 2, y(0), bar, height)} className={styles.bar} />
                  <text x={middle} y={HEIGHT - BOTTOM + 15} textAnchor="middle" className={styles.count}>
                    {changed.of || ''}
                  </text>
                  {index % everyNth === 0 && (
                    <text x={middle} y={HEIGHT - 6} textAnchor="middle">
                      {formatDay(day)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {shown && active !== null && (
          <p
            className={styles.tip}
            style={{ left: clampTip(LEFT + step * (active + 0.5), width), top: 0 }}
          >
            <b>{formatDay(shown.day)}</b>{' '}
            {shown.changed.of === 0
              ? 'no decisions'
              : `${shown.changed.wrong} of ${shown.changed.of} changed, ${percentOf(shown.changed)}%`}
          </p>
        )}
      </div>
      <figcaption>The small number below a column is how many decisions there were that day.</figcaption>
      <details>
        <summary>The same as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Changed</th>
              <th scope="col">Decisions</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {days
              .filter((day) => day.changed.of > 0)
              .map(({ day, changed }) => (
                <tr key={day}>
                  <th scope="row">{formatDay(day)}</th>
                  <td className="data">{changed.wrong}</td>
                  <td className="data">{changed.of}</td>
                  <td className="data">{percentOf(changed)}%</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

function percentOf({ wrong, of }: { wrong: number; of: number }): number {
  return of === 0 ? 0 : Math.round((wrong / of) * 100);
}

/** A column that is square on the baseline and rounded at its end. */
function column(x: number, base: number, width: number, height: number): string {
  if (height <= 0) return '';
  const radius = Math.min(4, width / 2, height);
  const top = base - height;
  return (
    `M${x},${base}V${top + radius}Q${x},${top} ${x + radius},${top}` +
    `H${x + width - radius}Q${x + width},${top} ${x + width},${top + radius}V${base}Z`
  );
}

function clampTip(x: number, width: number): number {
  return Math.min(Math.max(x, 110), width - 110);
}
