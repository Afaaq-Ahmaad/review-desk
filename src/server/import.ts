import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseExtraction, type Extraction } from '@/core/extraction';
import { reasonsFor, scoreOf } from '@/core/priority';
import type { Database } from './database';
import { note } from './documents';
import { readImageHeader, type ImageHeader } from './image-header';
import { traceImport } from './tracing';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** Files by their path inside the import folder, with forward slashes. */
export type ImportFiles = ReadonlyMap<string, () => Promise<Buffer>>;

export interface ImportLine {
  file: string;
  docId: string | null;
  outcome: 'queued' | 'passed' | 'replaced' | 'unchanged' | 'rejected';
  /** Why a file was rejected, or a remark about one that was not. */
  notes: string[];
}

/**
 * Imports every .json file. A bad file does not stop the good ones: each document is stored in
 * its own transaction and gets its own line in the report.
 */
export async function importFiles(
  database: Database,
  files: ImportFiles,
  /** For sample history: pretend that the import happened then. */
  at: Date = new Date(),
): Promise<ImportLine[]> {
  const documents = [...files.keys()].filter((name) => name.toLowerCase().endsWith('.json')).sort();
  const report: ImportLine[] = [];
  for (const name of documents) report.push(await importOne(database, files, name, at));
  return report;
}

async function importOne(
  database: Database,
  files: ImportFiles,
  file: string,
  at: Date,
): Promise<ImportLine> {
  const rejected = (docId: string | null, notes: string[]): ImportLine => ({
    file,
    docId,
    outcome: 'rejected',
    notes,
  });

  const text = (await (files.get(file) as () => Promise<Buffer>)()).toString('utf8');
  const parsed = parseExtraction(text);
  if (!parsed.ok) return rejected(null, parsed.problems);
  const { extraction } = parsed;

  const image = await findImage(files, file, extraction.image);
  if (typeof image === 'string') return rejected(extraction.doc_id, [image]);

  const about = { 'import.file': file, 'import.run': extraction.run.id, 'image.bytes': image.bytes.length };
  return traceImport(extraction.doc_id, about, async (traceContext, span) => {
    const line = await store(database, file, extraction, image, at, traceContext);
    span.setAttribute('import.outcome', line.outcome);
    return line;
  });
}

interface FoundImage {
  bytes: Buffer;
  header: ImageHeader;
  sha256: string;
}

/** The image, or a sentence that says why there is none. */
async function findImage(
  files: ImportFiles,
  jsonFile: string,
  imagePath: string,
): Promise<FoundImage | string> {
  const wanted = path.posix.normalize(imagePath.replace(/\\/g, '/'));
  const besideJson = path.posix.join(path.posix.dirname(jsonFile), wanted);
  // A browser sends chosen files without their folders, so the bare name is the last resort.
  const read =
    files.get(besideJson) ?? files.get(wanted) ?? files.get(path.posix.basename(wanted));
  if (!read) return `image "${imagePath}" is not in the import; it was looked for at ${besideJson}`;

  const bytes = await read();
  if (bytes.length > MAX_IMAGE_BYTES) {
    return `image "${imagePath}" is ${Math.round(bytes.length / 1024 / 1024)} MB; the limit is 20 MB`;
  }
  const header = readImageHeader(bytes);
  if (!header) return `image "${imagePath}" is not a readable PNG, JPEG or WebP file`;
  return { bytes, header, sha256: sha256(bytes) };
}

async function store(
  database: Database,
  file: string,
  extraction: Extraction,
  image: FoundImage,
  at: Date,
  traceContext: string | null,
): Promise<ImportLine> {
  const docId = extraction.doc_id;
  const contentHash = sha256(`${JSON.stringify(extraction)}${image.sha256}`);

  return database.transaction(async (sql) => {
    const [existing] = await sql.query<{ content_hash: string; run_id: string; touched: boolean }>(
      `select content_hash, run_id,
         state = 'approved'
           or (claimed_by is not null and claim_expires_at > now())
           or exists (select 1 from events where events.doc_id = documents.doc_id and type = 'settle')
           as touched
       from documents where doc_id = $1 for update`,
      [docId],
    );
    if (existing?.content_hash === contentHash) {
      return { file, docId, outcome: 'unchanged', notes: ['is already here with the same content'] };
    }
    if (existing?.touched) {
      const notes = [
        `doc_id "${docId}" is already here from run ${existing.run_id}, and a person has worked on it. ` +
          'Give the new version its own doc_id.',
      ];
      return { file, docId, outcome: 'rejected', notes };
    }

    await sql.query(
      `insert into images (sha256, media_type, width, height, bytes)
       values ($1, $2, $3, $4, $5) on conflict do nothing`,
      [image.sha256, image.header.mediaType, image.header.width, image.header.height, image.bytes],
    );
    const isPassed = extraction.route === 'auto';
    await sql.query(
      `insert into documents
         (doc_id, extraction, content_hash, image_sha256, run_id, state, score, reasons, imported_at,
          trace_context)
       values ($1, $2::jsonb, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
       on conflict (doc_id) do update set
         extraction = excluded.extraction, content_hash = excluded.content_hash,
         image_sha256 = excluded.image_sha256, run_id = excluded.run_id, state = excluded.state,
         score = excluded.score, reasons = excluded.reasons, imported_at = excluded.imported_at,
         trace_context = excluded.trace_context`,
      [
        docId,
        JSON.stringify(extraction),
        contentHash,
        image.sha256,
        extraction.run.id,
        isPassed ? 'passed' : 'waiting',
        scoreOf(extraction),
        JSON.stringify(reasonsFor(extraction)),
        at.toISOString(),
        traceContext,
      ],
    );
    await note(sql, docId, 'imported', null, { file, run: extraction.run.id }, { at });

    if (existing) {
      return { file, docId, outcome: 'replaced', notes: [`replaces the version of run ${existing.run_id}`] };
    }
    return { file, docId, outcome: isPassed ? 'passed' : 'queued', notes: [] };
  });
}

/** All files under a folder, or one JSON file together with the folder it is in. */
export async function filesUnder(target: string): Promise<ImportFiles> {
  const info = await stat(target);
  const root = info.isDirectory() ? target : path.dirname(target);
  const names = await readdir(root, { recursive: true, withFileTypes: true });
  const files = new Map<string, () => Promise<Buffer>>();
  for (const entry of names) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const isOtherJson = !info.isDirectory() && full.endsWith('.json') && full !== path.resolve(target);
    if (isOtherJson) continue;
    files.set(path.relative(root, full).split(path.sep).join('/'), () => readFile(full));
  }
  return files;
}

/** The report as lines for a terminal. */
export function formatReport(report: readonly ImportLine[]): string {
  const lines = report.flatMap((line) => {
    if (line.outcome !== 'rejected') {
      const remark = line.notes.length > 0 ? ` (${line.notes.join('; ')})` : '';
      return [`${line.outcome.padEnd(9)} ${line.docId}${remark}`];
    }
    return [`rejected  ${line.file}`, ...line.notes.map((text) => `            ${text}`)];
  });
  const rejected = report.filter((line) => line.outcome === 'rejected').length;
  const summary = `${report.length - rejected} of ${report.length} documents imported.`;
  return [...lines, summary].join('\n');
}

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}
