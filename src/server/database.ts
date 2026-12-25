import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

/** The little that the rest of the code needs from a database. */
export interface Sql {
  query<Row>(text: string, parameters?: unknown[]): Promise<Row[]>;
}

export interface Database extends Sql {
  readonly kind: 'postgres' | 'pglite';
  transaction<Result>(work: (sql: Sql) => Promise<Result>): Promise<Result>;
  /** Runs several statements at once, without parameters. For migrations. */
  script(text: string): Promise<void>;
  close(): Promise<void>;
}

export function openPostgres(connectionString: string): Database {
  const pool = new pg.Pool({ connectionString, max: 10 });
  // An idle connection that the server closes must not end the process.
  pool.on('error', (error) => console.error('Postgres connection lost:', error.message));

  return {
    kind: 'postgres',
    async query<Row>(text: string, parameters: unknown[] = []) {
      return (await pool.query(text, parameters)).rows as Row[];
    },
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await work({
          async query<Row>(text: string, parameters: unknown[] = []) {
            return (await client.query(text, parameters)).rows as Row[];
          },
        });
        await client.query('commit');
        client.release();
        return result;
      } catch (error) {
        const lost = await client.query('rollback').then(
          () => false,
          () => true,
        );
        client.release(lost);
        throw error;
      }
    },
    async script(text) {
      await pool.query(text);
    },
    async close() {
      await pool.end();
    },
  };
}

/** Postgres inside this process, for the demo. One connection, so transactions queue up. */
export function openEmbedded(directory: string): Database {
  if (!directory.startsWith('memory://')) mkdirSync(directory, { recursive: true });
  const lite = new PGlite(directory);

  return {
    kind: 'pglite',
    async query<Row>(text: string, parameters: unknown[] = []) {
      return (await lite.query<Row>(text, parameters)).rows;
    },
    async transaction<Result>(work: (sql: Sql) => Promise<Result>) {
      return lite.transaction<Result>((transaction) =>
        work({
          async query<Row>(text: string, parameters: unknown[] = []) {
            return (await transaction.query<Row>(text, parameters)).rows;
          },
        }),
      );
    },
    async script(text) {
      await lite.exec(text);
    },
    async close() {
      await lite.close();
    },
  };
}

export function openFromEnvironment(environment: NodeJS.ProcessEnv = process.env): Database {
  if (environment['DATABASE_URL']) return openPostgres(environment['DATABASE_URL']);
  if (environment['REVIEW_DESK_DEMO_DIR']) return openEmbedded(environment['REVIEW_DESK_DEMO_DIR']);
  throw new Error(
    'No database. Set DATABASE_URL to a Postgres connection string, or run `pnpm demo` to try ' +
      'review-desk with an embedded one.',
  );
}

const shared = globalThis as { reviewDeskDatabase?: Database };

/** The one database of this server process. Kept on globalThis so that hot reload does not open a second. */
export function database(): Database {
  shared.reviewDeskDatabase ??= openFromEnvironment();
  return shared.reviewDeskDatabase;
}
