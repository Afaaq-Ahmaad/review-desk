import { redirect } from 'next/navigation';
import { ReviewDesk } from '@/desk/ReviewDesk';
import { currentReviewer } from '@/server/http';

type Props = { params: Promise<{ docId: string }> };

export async function generateMetadata({ params }: Props) {
  return { title: decodeURIComponent((await params).docId) };
}

export default async function DocumentPage({ params }: Props) {
  const reviewer = await currentReviewer();
  if (!reviewer) redirect('/');
  return <ReviewDesk reviewer={reviewer} docId={decodeURIComponent((await params).docId)} />;
}
