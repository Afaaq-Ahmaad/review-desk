import { redirect } from 'next/navigation';
import { ReviewDesk } from '@/desk/ReviewDesk';
import { currentReviewer } from '@/server/http';

export const metadata = { title: 'Review' };

export default async function NextDocumentPage() {
  const reviewer = await currentReviewer();
  if (!reviewer) redirect('/');
  return <ReviewDesk reviewer={reviewer} docId={null} />;
}
