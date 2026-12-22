import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import type { SavedPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import {
  deletedSymptomIds,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import { decodeAgentMemoryRecord } from './agentMemoryStorageRecords';
import { completeSummaryDeletion } from './summaryDeletionPolicy';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';

/** Exact direct denial shared by the archive guard and Recent metadata writers.
 * Deleting a cited symptom keeps a saved result with known inputs on display,
 * as for any other record. Its closing marker and the freshness checks stop
 * new use. A result with unknown inputs stays private. */
const directSources = (knownInputs: string) => `(NOT EXISTS (
  SELECT 1 FROM symptom_summary_sources s
  JOIN legacy_symptom_deleted d ON s.record_kind = 'symptom_entry' AND d.id = s.record_id
  WHERE s.summary_id = r.id
) OR ${knownInputs})`;
export const visibleDirectSummarySources = directSources(`EXISTS (
  SELECT 1 FROM symptom_summary_runs kept WHERE kept.id = r.id
    AND ${completeSummaryDeletion.replaceAll('result_json', 'kept.result_json')}
)`);

const summarySymptomKey = (alias: string) =>
  localQueryTimestampKeyExpression(
    `coalesce(json_extract(${alias}.payload_json, '$.startedAt'), ${alias}.effective_at)`,
  );

export function matchingSummarySymptomPeriod(alias: string) {
  const key = summarySymptomKey(alias);
  return `p.topic='symptoms' AND ${key}>=p.from_key AND ${key}<p.to_key`;
}

// Drive the check from the summary's period rows and deleted markers so SQLite
// resolves each deleted symptom by primary key instead of scanning
// symptom_entries. Both joins are CROSS: a plain one lets SQLite move it first.
export const visiblePeriodSummarySources = `NOT EXISTS (
  SELECT 1 FROM symptom_summary_periods p
  CROSS JOIN legacy_symptom_deleted d
  CROSS JOIN symptom_entries h ON h.id=d.id
  WHERE p.summary_id=r.id AND (${matchingSummarySymptomPeriod('h')})
)`;

/** The existing exact typed reviewed-memory ownership check; split solely so
 * the list writer can maintain denial-only metadata using the same rule. */
export function reviewedMemoryFollowsSymptom(memory: string, symptom: string) {
  // json_each emits raw SQL text for JSON strings. A scalar string (even
  // one containing object-looking text) cannot witness a typed reference.
  const references = "'$.meta.provenance.sourceReferences'";
  const refs = `json_each(CASE WHEN json_type(${memory}, ${references})='array'
    THEN json_extract(${memory}, ${references}) ELSE '[]' END) ref`;
  const object = "(CASE WHEN ref.type='object' THEN ref.value ELSE '{}' END)";
  const id = `CASE WHEN json_type(${object}, '$.id')='text' THEN json_extract(${object}, '$.id') END`;
  const kind = `json_extract(${object}, '$.kind')`;
  return `(NOT EXISTS (SELECT 1 FROM ${refs} WHERE ${id} = ${symptom})
    OR EXISTS (SELECT 1 FROM ${refs} WHERE ${id} = ${symptom}
      AND (json_type(${object}, '$.kind') IS NOT 'text' OR trim(${kind}) = ''
        OR ${kind} = 'symptom_entry')))`;
}
function readReviewedSummarySources(memory: string) {
  return `NOT EXISTS (
  SELECT 1 FROM symptom_summary_sources s JOIN agent_memory_records m ON m.id = s.record_id
  JOIN json_each(${memory}, '$.meta.provenance.sourceIds') i
  JOIN legacy_symptom_deleted d ON d.id = i.value
  WHERE s.summary_id = r.id AND s.record_kind = 'reviewed_memory'
    AND ${reviewedMemoryFollowsSymptom(memory, 'd.id')}
)`;
}

export const visibleReviewedSummarySources =
  readReviewedSummarySources('m.record_json');
/** Damaged historical memory cannot block an unrelated catalog writer. The
 * independent live read still decides visibility and never accepts its claims. */
export const safeReviewedMemoryBody = (body: string) =>
  `(CASE WHEN json_valid(${body}) THEN ${body} ELSE '{}' END)`;
export const indexedReviewedSummarySources = readReviewedSummarySources(
  safeReviewedMemoryBody('m.record_json'),
);

/** A pending deletion of a period's symptom or of a memory's source hides the
 * prose. A cited symptom keeps it for display; see visibleDirectSummarySources. */
export const visibleSummary = `${visibleDirectSummarySources} AND ${visibleReviewedSummarySources} AND ${visiblePeriodSummarySources}`;
/** The same rule over the Recent index, whose rows already recorded whether
 * the inputs are known, so the page never reads a saved body. */
export const visibleIndexedSummary = `${directSources('r.history_ok = 1')} AND ${visibleReviewedSummarySources} AND ${visiblePeriodSummarySources}`;

/** Revalidate before writing so a completed model response cannot cross the fence. */
export async function assertSummarySourceAvailable(
  tx: SqlExecutor,
  kind: string,
  id: string,
  source: string,
): Promise<void> {
  const deleted = await deletedSymptomIds(tx);
  if (
    (kind === 'symptom_entry' && deleted.has(id)) ||
    (kind === 'reviewed_memory' &&
      referencesDeletedSymptom(decodeAgentMemoryRecord(source), deleted))
  ) {
    throw new RetainedSourceInvalidError(
      'A cited source was removed before saving.',
      'deleted',
    );
  }
}

/** A pending typed symptom removal fences only the affected symptom period. */
export async function assertSymptomPeriodAvailable(
  tx: SqlExecutor,
  source: SavedPeriodSummarySource,
) {
  if (source.scope.topic !== 'symptoms' || !(await deletedSymptomIds(tx)).size)
    return;
  const at = localQueryTimestampKeyExpression(
    "coalesce(json_extract(h.payload_json, '$.startedAt'), h.effective_at)",
  );
  const result = await tx.execute(
    `SELECT h.id FROM symptom_entries h JOIN legacy_symptom_deleted d ON d.id = h.id WHERE ${at} >= ? AND ${at} < ? LIMIT 1`,
    [
      localQueryTimestampKey(source.scope.window.fromInclusive),
      localQueryTimestampKey(source.scope.window.toExclusive),
    ],
  );
  if (result.rows.length)
    throw new RetainedSourceInvalidError(
      'A symptom period source was removed.',
      'deleted',
    );
}
