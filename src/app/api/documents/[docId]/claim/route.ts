import { database } from '@/server/database';
import { claimDocument } from '@/server/documents';
import { post } from '@/server/http';

export const POST = post(({ reviewer, docId }) => claimDocument(database(), reviewer, docId));
