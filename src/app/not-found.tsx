import Link from 'next/link';
import buttons from '@/ui/Button.module.css';
import styles from '@/desk/ReviewDesk.module.css';

export default function NotFound() {
  return (
    <main className={styles.panel}>
      <h1>There is no such page.</h1>
      <p>The document may have been imported under another name.</p>
      <p className={styles.links}>
        <Link className={buttons.primary} href="/">
          Queue
        </Link>
      </p>
    </main>
  );
}
