import type { Glimpse as GlimpseData } from '@/server/queue';
import styles from './Glimpse.module.css';

const WIDTH = 132;
const HEIGHT = 34;

/** A small cut from the document around one value. Without a place, the top of the page. */
export function Glimpse({ url, width, height, box }: GlimpseData) {
  const [x, y, w, h] = box ?? [0, 0.04, 1, 0.04];
  const scale = Math.min((HEIGHT * 0.62) / (h * height), (WIDTH * 0.86) / (w * width), 2);
  const left = WIDTH / 2 - (x + w / 2) * width * scale;
  const top = HEIGHT / 2 - (y + h / 2) * height * scale;
  return (
    <span className={styles.glimpse} style={{ width: WIDTH, height: HEIGHT }}>
      <img
        src={url}
        width={width}
        height={height}
        alt=""
        loading="lazy"
        decoding="async"
        style={{ transform: `translate(${left}px, ${top}px) scale(${scale})` }}
      />
    </span>
  );
}
