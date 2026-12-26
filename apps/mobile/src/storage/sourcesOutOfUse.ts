import type { VisitQuestion } from '@orot/domain';
import {
  listUnusableSourceIds,
  STORAGE_TABLES,
  type RecordKind,
  type SqlExecutor,
} from '@orot/storage';
import { defaultObservationEvidence } from '../healthEvidence/defaultObservationEvidence';
import { currentEvidenceCondition } from '../healthEvidence/evidenceCandidateScope';
import {
  canReadSessionMetadata,
  visibleConversationOwner,
} from './historicalMemoryRevocation';
import {
  notMarkedDeleted,
  resultsClosedToMemory,
  tableNames,
} from './resultsClosedToMemory';

type Tables = ReadonlySet<unknown>;
/** The row `r` can outlive its source. So it also has no deletion mark, and no
 * newer transcript replaced what it was made from. */
const kept = (tables: Tables, kind: RecordKind, id = 'r.id') =>
  `AND ${currentEvidenceCondition(kind)} ${defaultObservationEvidence(kind)}
    AND ${notMarkedDeleted(tables, id, kind)}`;

/** The sources that are not records, by the table that each condition needs. The
 * ID of a photo is that of its message, '#' and its place there. */
const shown = (tables: Tables, table: string, kind: string, id: string) =>
  `EXISTS (SELECT 1 FROM ${table} r WHERE r.id = ${id}
    AND ${canReadSessionMetadata(tables) ? visibleConversationOwner(tables, 'r.session_id') : '0'}
    AND ${notMarkedDeleted(tables, 'r.id', kind)}${
      tables.has('conversation_deleted_artifacts')
        ? ' AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = r.id)'
        : ''
    })`;
const conversationSources: Readonly<
  Record<string, (tables: Tables) => string>
> = {
  // The person's own words. What was rewritten since is the answer only.
  conversation_artifacts: tables =>
    shown(
      ...([tables, 'conversation_artifacts'] as const),
      ...(['conversation_user_statement', 'wanted.value'] as const),
    ),
  conversation_direct_photo_replies: tables =>
    shown(
      ...([tables, 'conversation_direct_photo_replies'] as const),
      'conversation_photo',
      "substr(wanted.value, 1, instr(wanted.value, '#') - 1)",
    ),
  meal_entries: tables =>
    `EXISTS (SELECT 1 FROM meal_entries r WHERE r.id = wanted.value AND r.deleted_at IS NULL
        AND ${notMarkedDeleted(tables, 'r.id', 'meal_record')})`,
};

const aiResult =
  /^generated-artifact:(generated_conversation|generated_summary|generated_research):(.+)$/u;
type ResultKind = Parameters<
  Awaited<ReturnType<typeof resultsClosedToMemory>>
>[0];

/** Of these IDs of AI results, the ones that no memory may rest on any more. */
async function resultsOutOfUse(sql: SqlExecutor, ids: readonly string[]) {
  if (!ids.length) return [];
  const byKind = new Map<ResultKind, string[]>();
  for (const id of ids) {
    const [, kind, key] = aiResult.exec(id)!;
    const known = byKind.get(kind as ResultKind) ?? [];
    byKind.set(kind as ResultKind, [...known, key!]);
  }
  const closedToMemory = await resultsClosedToMemory(sql);
  const out: string[] = [];
  for (const [kind, known] of byKind)
    for (const key of await closedToMemory(kind, known))
      out.push(`generated-artifact:${kind}:${key}`);
  return out;
}

/** Which of these source IDs AI can no longer use: the source was deleted or
 * replaced, or is kept from AI. Each ID is judged by what it names: a record, a
 * history entry, an outside sample, a message, photo or meal of a Conversation,
 * or an AI result. A version of a health period has checks of its own. */
export async function listSourcesOutOfUse(
  sql: SqlExecutor,
  ids: readonly string[],
): Promise<string[]> {
  const results = ids.filter(id => aiResult.test(id));
  const others = ids.filter(
    id => !aiResult.test(id) && !id.startsWith('health-period-version-'),
  );
  if (!others.length) return resultsOutOfUse(sql, results);
  const tables = await tableNames(sql);
  const usable = [
    ...Object.entries(STORAGE_TABLES).map(
      ([kind, { table }]) =>
        `EXISTS (SELECT 1 FROM ${table} r WHERE r.id = wanted.value ${kept(tables, kind as RecordKind)})`,
    ),
    ...Object.entries(conversationSources).flatMap(([table, condition]) =>
      tables.has(table) ? [condition(tables)] : [],
    ),
  ];
  const { rows } = await sql.execute(
    `SELECT wanted.value AS id, ${notMarkedDeleted(tables, 'wanted.value', 'manual_history')} AS note
      FROM json_each(?) wanted WHERE NOT (${usable.join(' OR ')})`,
    [JSON.stringify(others)],
  );
  const [notes, marked] = [1, 0].map(note =>
    rows.flatMap(row => (row.note === note ? [String(row.id)] : [])),
  ) as [string[], string[]];
  return [
    ...marked,
    // A deletion can name the sample itself or the record that holds it.
    ...(await listUnusableSourceIds(
      sql,
      notes,
      kind =>
        `${kept(tables, kind)} AND ${notMarkedDeleted(tables, 'wanted.value', kind)}`,
    )),
    ...(await resultsOutOfUse(sql, results)),
  ];
}

/** The IDs of the sources that a question names, whatever else it cites. An
 * excerpt, a meal, a photo, an AI result and a record beside its source are
 * named apart from the sources of its provenance. The cited memories and health periods have
 * checks of their own. */
export const sourcesOf = (question: VisitQuestion) => [
  ...(question.appointmentId ? [question.appointmentId] : []),
  ...question.provenance.sourceRecordIds,
  ...question.evidenceSpanIds,
  ...(question.generatedArtifactSources ?? []).map(
    ({ kind, id }) => `generated-artifact:${kind}:${id}`,
  ),
  // A photo of another ID is one that the Conversation did not keep as a reply.
  ...(question.conversationSources ?? []).flatMap(({ kind, id }) =>
    kind !== 'conversation_photo' || /^photo-reply:.*#/su.test(id) ? [id] : [],
  ),
  // The two IDs differ only for a record of a recording or document.
  ...(question.generation?.sources ?? []).flatMap(
    ({ sourceKind, sourceId, evidenceId }) =>
      sourceKind === 'personal_record' && evidenceId !== sourceId
        ? [evidenceId]
        : [],
  ),
];

/** The one rule for the sources that saved visit questions name, for the upgrade
 * and for each new save. It also takes `ids` that are named elsewhere. A question
 * that cites a memory holds the source IDs of that memory next to those of the
 * records that it cites itself, and nothing tells them apart. So none is
 * skipped: each is judged by what it names. */
export const questionSourcesOutOfUse = (
  sql: SqlExecutor,
  questions: readonly VisitQuestion[],
  ids: readonly string[] = [],
) =>
  listSourcesOutOfUse(sql, [
    ...new Set([...ids, ...questions.flatMap(sourcesOf)]),
  ]);
