import styles from './Key.module.css';

/** A key on the keyboard, drawn small beside what it does. */
export function Key({ children }: { children: string }) {
  return <kbd className={styles.key}>{children}</kbd>;
}
