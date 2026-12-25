import { notFound } from 'next/navigation';
import { DocumentHistory } from '@/history/DocumentHistory';
import { database } from '@/server/database';
import { readHistory } from '@/server/history';
import { currentReviewer } from '@/server/http';

type Props = { params: Promise<{ docId: string }> };

export async function generateMetadata({ params }: Props) {
  return { title: `History of ${decodeURIComponent((await params).docId)}` };
}

export default async function HistoryPage({ params }: Props) {
  const history = await readHistory(database(), decodeURIComponent((await params).docId));
  if (!history) notFound();
  return <DocumentHistory history={history} reviewer={await currentReviewer()} />;
}
