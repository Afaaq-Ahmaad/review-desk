import { redirect } from 'next/navigation';
import { ImportForm } from '@/importing/ImportForm';
import { currentReviewer } from '@/server/http';
import styles from './page.module.css';

export const metadata = { title: 'Import' };

export default async function ImportPage() {
  if (!(await currentReviewer())) redirect('/');
  return (
    <main className={styles.page}>
      <h1>Import documents</h1>
      <p>
        One JSON file for each document, in the format extraction v1, together with the image it
        names. Every file is checked first. A file with a mistake is rejected with the reason, and
        the others still go in.
      </p>
      <ImportForm />
      <p>
        From a terminal: <code className="data">pnpm documents:import path/to/folder</code>
      </p>
    </main>
  );
}
