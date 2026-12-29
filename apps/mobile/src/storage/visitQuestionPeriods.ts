import {
  healthPeriodTriggerNames,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { retireHealthPeriodMarkerGuards } from './healthPeriodMarkerGuards';
import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { ensureHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { healthPeriodDependencyId } from './healthPeriodDependencies';
import { persistedPeriodTopics } from './measurementPeriodTopic';

/** Install on every database opening, including restored backups, before health mutations can occur. */
export async function setupVisitQuestionPeriods(tx: SqlExecutor) {
  await ensureHealthContextGeneration(tx);
  // These are the existing memory adapter's tables, not another memory store.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_records (id TEXT PRIMARY KEY NOT NULL, record_json TEXT NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS agent_memory_removed_sources (source_id TEXT PRIMARY KEY NOT NULL)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS visit_question_periods (question_id TEXT NOT NULL, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL, dependency_id TEXT NOT NULL, PRIMARY KEY(question_id, topic, from_key, to_key))',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS visit_question_period_scope ON visit_question_periods (topic, from_key, to_key)',
  );
  // Under a new name: the one before also deleted the memory of the visit, which
  // now outlives the question (see completeSavedMemorySources). Reads run this at
  // the same time in one transaction, so it cannot replace a definition.
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS visit_question_periods_removed AFTER DELETE ON visit_questions BEGIN
    DELETE FROM visit_question_periods WHERE question_id = OLD.id; END`);
  // Saved questions stay as saved when a health row that only falls inside
  // a cited period is added, edited, moved, deleted, corrected or logically
  // removed. Directly cited sources and an explicit question removal keep
  // their own paths. Runs on every opening: only triggers an earlier build
  // installed are dropped, so the schema cookie stays stable afterwards.
  await retireTriggerDefinitions(tx, [
    'visit_question_period_question_deleted',
    ...healthPeriodTriggerNames('visit_question_period_deleted_', ['']),
    ...healthPeriodTriggerNames('visit_question_period_moved_', ['']),
    ...healthPeriodTriggerNames('visit_question_period_stale_', [
      '_insert',
      '_update',
    ]),
  ]);
  await retireHealthPeriodMarkerGuards(tx, 'visit_question_period_logical');
}

/** Save normalized dependencies atomically with the question; fixed descriptors remain in its backup payload too.
 * A period already saved is only read, so checking a question again writes nothing. */
export const appendVisitQuestionPeriod = (
  tx: SqlExecutor,
  questionId: string,
  source: VisitQuestionHealthContextSource,
) => appendVisitQuestionPeriods(tx, [{ questionId, source }]);

/** The same for the periods of many questions: one read, and one write only
 * when some are missing. */
export async function appendVisitQuestionPeriods(
  tx: SqlExecutor,
  cited: readonly Readonly<{
    questionId: string;
    source: VisitQuestionHealthContextSource;
  }>[],
) {
  if (!cited.length) return;
  const expanded = cited.flatMap(({ questionId, source }) => {
    const from = localQueryTimestampKey(source.scope.window.fromInclusive);
    const to = localQueryTimestampKey(source.scope.window.toExclusive);
    return persistedPeriodTopics(source.scope, source.measurementKinds).map(
      topic => ({
        row: [questionId, topic, from, to] as const,
        source,
      }),
    );
  });
  const periods = expanded.map(({ row }) => row);
  const field = (index: number) => `json_extract(wanted.value, '$[${index}]')`;
  const { rows } = await tx.execute(
    `SELECT wanted.key AS position FROM json_each(?) wanted WHERE NOT EXISTS (
      SELECT 1 FROM visit_question_periods saved WHERE saved.question_id = ${field(0)}
        AND saved.topic = ${field(1)} AND saved.from_key = ${field(2)} AND saved.to_key = ${field(3)})`,
    [JSON.stringify(periods)],
  );
  if (!rows.length) return;
  const missing = rows.map(row => {
    const position = Number(row.position);
    return [
      ...periods[position]!,
      healthPeriodDependencyId(expanded[position]!.source),
    ];
  });
  await tx.execute(
    `INSERT OR IGNORE INTO visit_question_periods (question_id, topic, from_key, to_key, dependency_id)
      SELECT ${[0, 1, 2, 3, 4].map(field).join(', ')} FROM json_each(?) wanted`,
    [JSON.stringify(missing)],
  );
}
