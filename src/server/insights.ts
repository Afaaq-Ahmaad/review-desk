import type { Box } from '@/core/extraction';
import { labelFor, parseItemKey } from '@/core/fields';
import type { Sql } from './database';
import type { Glimpse } from './queue';

/** Wrong out of how many. */
export interface Share {
  wrong: number;
  of: number;
}

export interface FieldInsight {
  field: string;
  label: string;
  /** Decisions that changed the value the readers had settled on. */
  changed: Share;
  byReader: Record<string, Share>;
}

export interface DayInsight {
  day: string;
  changed: Share;
}

export interface LatestCorrection {
  docId: string;
  field: string;
  label: string;
  before: string | null;
  after: string | null;
  reason: string;
  by: string;
  at: string;
  glimpse: Glimpse;
}

export interface Insights {
  documents: number;
  changed: Share;
  readers: string[];
  allFields: Record<string, Share>;
  fields: FieldInsight[];
  days: DayInsight[];
  latest: LatestCorrection[];
  sources: { dataset: string; documents: number }[];
  /** Names that came with the demo. Nobody made those decisions. */
  scriptedReviewers: string[];
}

const IN_FORCE = 'corrections.withdrawn_at is null';
const DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the corrections in force say about the readers. */
export async function readInsights(sql: Sql): Promise<Insights> {
  const decisions = await sql.query<{ field: string; wrong: number; of: number }>(
    `select field, count(*) filter (where action = 'corrected')::int as wrong, count(*)::int as of
     from corrections where ${IN_FORCE} group by field`,
  );
  const verdicts = await sql.query<{ field: string; reader: string; wrong: number; of: number }>(
    `select field, verdict->>'reader' as reader, count(*)::int as of,
       count(*) filter (where not (verdict->>'right')::boolean)::int as wrong
     from corrections, jsonb_array_elements(verdicts) as verdict
     where ${IN_FORCE} group by 1, 2 order by reader`,
  );
  const days = await sql.query<{ day: string; wrong: number; of: number }>(
    `select to_char(corrected_at at time zone 'utc', 'YYYY-MM-DD') as day,
       count(*) filter (where action = 'corrected')::int as wrong, count(*)::int as of
     from corrections where ${IN_FORCE} group by 1 order by 1 desc limit ${DAYS}`,
  );
  const latest = await sql.query<
    Omit<LatestCorrection, 'label' | 'at' | 'glimpse'> & {
      at: Date;
      sha: string;
      width: number;
      height: number;
      box: Box | null;
    }
  >(
    `select doc_id as "docId", field, before_value as before, after_value as after, reason,
       corrected_by as by, corrected_at as at, image_sha256 as sha, width, height,
       (select item->'box' from jsonb_array_elements(extraction->'fields') as item
        where item->>'name' = field and jsonb_typeof(item->'box') = 'array') as box
     from corrections join documents using (doc_id) join images on sha256 = image_sha256
     where ${IN_FORCE} and action = 'corrected'
     order by corrected_at desc, field limit 12`,
  );
  const sources = await sql.query<{ dataset: string; documents: number }>(
    `select coalesce(extraction->'source'->>'dataset', 'unknown') as dataset,
       count(*)::int as documents
     from documents where state = 'approved' group by 1 order by 2 desc, 1`,
  );
  const scripted = await sql.query<{ by: string }>(
    `select distinct corrected_by as by from corrections
     where ${IN_FORCE} and corrected_by like 'sample-%' order by 1`,
  );

  const readers = [...new Set(verdicts.map((row) => row.reader))];
  const fields = groupByField(decisions, verdicts);
  return {
    documents: sources.reduce((sum, row) => sum + row.documents, 0),
    changed: add(decisions),
    readers,
    allFields: Object.fromEntries(
      readers.map((reader) => [reader, add(verdicts.filter((row) => row.reader === reader))]),
    ),
    fields,
    days: withQuietDays(days.reverse()),
    latest: latest.map(({ at, sha, width, height, box, ...row }) => ({
      ...row,
      label: labelFor(row.field),
      at: at.toISOString(),
      glimpse: { url: `/api/images/${sha}`, width, height, box },
    })),
    sources,
    scriptedReviewers: scripted.map((row) => row.by),
  };
}

/** Prices of all items count as one field, or every row would be its own line. */
function groupOf(field: string): { field: string; label: string } {
  const item = parseItemKey(field);
  if (!item) return { field, label: labelFor(field) };
  const part = { name: 'name', qty: 'quantity', price: 'price' }[item.part];
  return { field: `line_items.${item.part}`, label: `Item ${part}` };
}

function groupByField(
  decisions: (Share & { field: string })[],
  verdicts: (Share & { field: string; reader: string })[],
): FieldInsight[] {
  const groups = new Map<string, FieldInsight>();
  for (const row of decisions) {
    const { field, label } = groupOf(row.field);
    const group = groups.get(field) ?? { field, label, changed: { wrong: 0, of: 0 }, byReader: {} };
    group.changed = add([group.changed, row]);
    groups.set(field, group);
  }
  for (const row of verdicts) {
    const group = groups.get(groupOf(row.field).field);
    if (!group) continue;
    group.byReader[row.reader] = add([group.byReader[row.reader] ?? { wrong: 0, of: 0 }, row]);
  }
  return [...groups.values()].sort(
    (a, b) => b.changed.wrong - a.changed.wrong || b.changed.of - a.changed.of || a.label.localeCompare(b.label),
  );
}

function add(shares: readonly Share[]): Share {
  return {
    wrong: shares.reduce((sum, share) => sum + share.wrong, 0),
    of: shares.reduce((sum, share) => sum + share.of, 0),
  };
}

/** Days on which nobody decided anything keep their place, so that time runs evenly. */
function withQuietDays(days: (Share & { day: string })[]): DayInsight[] {
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return [];
  const byDay = new Map(days.map((day) => [day.day, day]));
  const result: DayInsight[] = [];
  const end = Date.parse(last.day);
  for (let time = Math.max(Date.parse(first.day), end - (DAYS - 1) * DAY_MS); time <= end; time += DAY_MS) {
    const day = new Date(time).toISOString().slice(0, 10);
    const { wrong = 0, of = 0 } = byDay.get(day) ?? {};
    result.push({ day, changed: { wrong, of } });
  }
  return result;
}
