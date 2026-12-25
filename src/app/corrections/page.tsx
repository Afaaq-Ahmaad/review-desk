import { Corrections } from '@/insights/Corrections';
import { database } from '@/server/database';
import { readInsights } from '@/server/insights';

export const metadata = { title: 'Corrections' };
export const dynamic = 'force-dynamic';

export default async function CorrectionsPage() {
  return <Corrections insights={await readInsights(database())} />;
}
