/**
 * Runs a command with TEST_DATABASE_URL set to a real Postgres.
 *
 * In CI the variable is already there. On a laptop this starts a throwaway server from the
 * Postgres programs that are installed, with its data in .data/ and on its own port, and stops
 * exactly that server afterwards.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const PORT = 4329;
const DATA = path.resolve('.data/test-postgres');

function findPostgres(): string {
  const candidates = [process.env['PG_BIN']];
  try {
    candidates.push(execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim());
  } catch {
    // pg_config is not installed; look in the usual places.
  }
  for (const root of ['/opt/homebrew/opt', '/usr/local/opt', '/usr/lib/postgresql']) {
    if (!existsSync(root)) continue;
    const versions = readdirSync(root).filter((name) => /^(postgresql@)?\d+$|^postgresql@/.test(name));
    for (const version of versions.sort().reverse()) candidates.push(path.join(root, version, 'bin'));
  }
  const found = candidates.find((bin) => bin && existsSync(path.join(bin, 'initdb')));
  if (found) return found;
  throw new Error(
    'No Postgres programs found. Install Postgres, set PG_BIN to its bin folder, ' +
      'or set TEST_DATABASE_URL to a server that may be written to.',
  );
}

async function startPostgres(): Promise<{ url: string; stop: () => Promise<void> }> {
  const bin = findPostgres();
  rmSync(DATA, { recursive: true, force: true });
  execFileSync(path.join(bin, 'initdb'), ['-D', DATA, '-U', 'postgres', '-A', 'trust', '--no-sync'], {
    stdio: 'ignore',
  });
  const server = spawn(
    path.join(bin, 'postgres'),
    ['-D', DATA, '-p', String(PORT), '-k', '', '-c', 'listen_addresses=127.0.0.1', '-c', 'fsync=off'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  await new Promise<void>((resolve, reject) => {
    let log = '';
    server.stderr.on('data', (chunk: Buffer) => {
      log += chunk.toString();
      if (log.includes('ready to accept connections')) resolve();
    });
    server.once('exit', (code) => reject(new Error(`Postgres stopped with code ${code}:\n${log}`)));
  });
  return { url: `postgres://postgres@127.0.0.1:${PORT}/postgres`, stop: () => stop(server) };
}

/** SIGINT is Postgres's fast shutdown. It goes to the process started above and to no other. */
function stop(server: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    server.once('exit', () => {
      rmSync(DATA, { recursive: true, force: true });
      resolve();
    });
    server.kill('SIGINT');
  });
}

const [command, ...rest] = process.argv.slice(2);
if (!command) throw new Error('Usage: tsx scripts/with-postgres.ts <command> [arguments]');

const existing = process.env['TEST_DATABASE_URL'];
const postgres = existing ? null : await startPostgres();
const child = spawn(command, rest, {
  stdio: 'inherit',
  env: { ...process.env, TEST_DATABASE_URL: existing ?? postgres?.url },
});
const code = await new Promise<number>((resolve) => child.once('exit', (exit) => resolve(exit ?? 1)));
await postgres?.stop();
process.exit(code);
