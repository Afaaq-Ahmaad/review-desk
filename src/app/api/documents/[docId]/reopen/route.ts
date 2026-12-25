import { database } from '@/server/database';
import { reopenDocument } from '@/server/documents';
import { post } from '@/server/http';

export const POST = post(({ reviewer, docId }) => reopenDocument(database(), reviewer, docId));
