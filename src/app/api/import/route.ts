import { database } from '@/server/database';
import { HttpError, post } from '@/server/http';
import { importFiles } from '@/server/import';

const MAX_FILES = 500;

/** The chosen files of the import page. Each part is named with its path inside the folder. */
export const POST = post(async ({ request }) => {
  const form = await request.formData();
  const files = new Map<string, () => Promise<Buffer>>();
  for (const [name, part] of form.entries()) {
    if (typeof part === 'string') continue;
    files.set(name, async () => Buffer.from(await part.arrayBuffer()));
  }
  if (files.size === 0) throw new HttpError(400, 'There are no files in the request.');
  if (files.size > MAX_FILES) throw new HttpError(413, `At most ${MAX_FILES} files at a time.`);
  return { report: await importFiles(database(), files) };
});
