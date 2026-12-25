import { Queue, type Tab } from '@/queue/Queue';
import { database } from '@/server/database';
import { currentReviewer } from '@/server/http';
import { readQueue } from '@/server/queue';

type Props = { searchParams: Promise<{ show?: string | string[] }> };

export default async function QueuePage({ searchParams }: Props) {
  const { show } = await searchParams;
  const tab: Tab = show === 'approved' || show === 'passed' ? show : 'waiting';
  return (
    <Queue
      key={tab}
      tab={tab}
      reviewer={await currentReviewer()}
      initial={await readQueue(database())}
    />
  );
}
