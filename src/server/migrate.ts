import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from './database';

const DIRECTORY = path.join(process.cwd(), 'src/server/migrations');

/** Runs the numbered SQL files that this database has not seen yet. Returns their names. */
export async function migrate(database: Database, directory = DIRECTORY): Promise<string[]> {
  await database.script(
    'create table if not exists migrations (name text primary key, run_at timestamptz not null default now())',
  );
  const files = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  const done = await database.query<{ name: string }>('select name from migrations');
  const pending = files.filter((name) => !done.some((row) => row.name === name));

  for (const name of pending) {
    const text = await readFile(path.join(directory, name), 'utf8');
    // The file and its line in the migrations table succeed or fail together. The lock makes a
    // second process wait, and the insert then stops it from running the file again.
    await database.script(
      `begin;
       select pg_advisory_xact_lock(4320);
       insert into migrations (name) values ('${name.replace(/'/g, "''")}');
       ${text}
       commit;`,
    );
  }
  return pending;
}
