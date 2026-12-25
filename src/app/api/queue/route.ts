import { database } from '@/server/database';
import { answer } from '@/server/http';
import { readQueue } from '@/server/queue';

export function GET(): Promise<Response> {
  return answer(() => readQueue(database()));
}
