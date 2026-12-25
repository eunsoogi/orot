import type { VisitQuestion } from '@orot/domain';
import {
  listUnusableSourceIds,
  STORAGE_TABLES,
  type RecordKind,
  type SqlExecutor,
} from '@orot/storage';
import { lacksSourceSpan } from '../aiFeatures/integration/savedVisitQuestionValidation';
import { usableSourceEvidence } from '../healthEvidence/usableSourceEvidence';
import { readClosedToModelUse } from './closedToModelUse';
import { savedResultInUse } from './savedResultInUse';

/** The row of a visit record can outlive its deleted source. */
const kept = (kind: RecordKind) =>
  kind === 'visit_question' || kind === 'visit_question_record'
    ? 'AND NOT EXISTS (SELECT 1 FROM source_deletion_tombstones fenced WHERE fenced.source_id = r.id)'
    : usableSourceEvidence(kind);

/** The sources that are not records, by the table that each condition needs. The
 * ID of a photo is that of its message, '#' and its place there. */
const shown = (table: string, id: string) =>
  `EXISTS (SELECT 1 FROM ${table} r JOIN conversation_artifact_sessions c
    ON c.id = r.session_id AND c.hidden = 0 WHERE r.id = ${id})`;
const messageOfPhoto = "substr(wanted.value, 1, instr(wanted.value, '#') - 1)";
const conversationSources: Readonly<Record<string, string>> = {
  // The person's own words. What was rewritten since is the answer only.
  conversation_artifacts: shown('conversation_artifacts', 'wanted.value'),
  conversation_direct_photo_replies: shown(
    'conversation_direct_photo_replies',
    messageOfPhoto,
  ),
  meal_entries:
    'EXISTS (SELECT 1 FROM meal_entries r WHERE r.id = wanted.value AND r.deleted_at IS NULL)',
};

const aiResult =
  /^generated-artifact:(generated_conversation|generated_summary|generated_research):(.+)$/u;
type ResultKind = Parameters<Awaited<ReturnType<typeof savedResultInUse>>>[0];

/** Of these IDs of AI results, the ones that no memory may rest on any more. */
async function resultsOutOfUse(sql: SqlExecutor, ids: readonly string[]) {
  const byKind = new Map<ResultKind, Map<string, string>>();
  for (const id of ids) {
    const [, kind, key] = aiResult.exec(id)!;
    const known = byKind.get(kind as ResultKind) ?? new Map<string, string>();
    byKind.set(kind as ResultKind, known.set(key!, id));
  }
  if (!byKind.size) return [];
  const inUse = await savedResultInUse(sql);
  // The rule for closed results follows links in the catalog of saved answers.
  // Without it no result was ever closed here.
  const { rows: catalog } = await sql.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_artifacts'",
  );
  const out: string[] = [];
  for (const [kind, known] of byKind) {
    const { rows } = await sql.execute(
      `SELECT wanted.value AS id FROM json_each(?) wanted WHERE ${inUse(kind, 'wanted.value')}`,
      [JSON.stringify([...known.keys()])],
    );
    const stored = rows.map(row => String(row.id));
    const closed = catalog.length
      ? await readClosedToModelUse(sql, stored, kind)
      : new Set<string>();
    for (const [key, id] of known)
      if (!stored.includes(key) || closed.has(key)) out.push(id);
  }
  return out;
}

/** Which of these source IDs AI can no longer use: the source was deleted or
 * replaced, or is kept from AI. Each ID is judged by what it names: a record, a
 * history entry, an outside sample, a message, photo or meal of a Conversation,
 * or an AI result. A version of a health period has checks of its own. */
async function listSourcesOutOfUse(
  sql: SqlExecutor,
  ids: readonly string[],
): Promise<string[]> {
  const results = ids.filter(id => aiResult.test(id));
  const others = ids.filter(
    id => !aiResult.test(id) && !id.startsWith('health-period-version-'),
  );
  if (!others.length) return resultsOutOfUse(sql, results);
  const { rows: tables } = await sql.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (SELECT value FROM json_each(?))`,
    [
      JSON.stringify([
        'conversation_artifact_sessions',
        ...Object.keys(conversationSources),
      ]),
    ],
  );
  const present = new Set(tables.map(row => row.name));
  const usable = [
    ...Object.entries(STORAGE_TABLES).map(
      ([kind, { table }]) =>
        `EXISTS (SELECT 1 FROM ${table} r WHERE r.id = wanted.value ${kept(kind as RecordKind)})`,
    ),
    ...Object.entries(conversationSources).flatMap(([table, condition]) =>
      present.has(table) &&
      (table === 'meal_entries' ||
        present.has('conversation_artifact_sessions'))
        ? [condition]
        : [],
    ),
  ];
  const { rows } = await sql.execute(
    `SELECT wanted.value AS id FROM json_each(?) wanted WHERE NOT (${usable.join(' OR ')})`,
    [JSON.stringify(others)],
  );
  return [
    ...(await listUnusableSourceIds(
      sql,
      rows.map(row => String(row.id)),
      usableSourceEvidence,
    )),
    ...(await resultsOutOfUse(sql, results)),
  ];
}

/** The one rule for the sources that saved visit questions name by ID, for the
 * upgrade and for each new save. It also takes `ids` that are named elsewhere. A
 * question that cites a memory holds the source IDs of that memory next to those
 * of the records that it cites itself, and nothing tells them apart. So none is
 * skipped: each is judged by what it names. The other sources of a question
 * without an excerpt are typed, as in lacksSourceSpan. */
export const questionSourcesOutOfUse = (
  sql: SqlExecutor,
  questions: readonly VisitQuestion[],
  ids: readonly string[] = [],
) =>
  listSourcesOutOfUse(sql, [
    ...new Set([
      ...ids,
      ...questions.flatMap(question => [
        ...(question.appointmentId ? [question.appointmentId] : []),
        ...(lacksSourceSpan(question)
          ? question.provenance.sourceRecordIds
          : []),
      ]),
    ]),
  ]);
