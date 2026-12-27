import {
  healthPeriodTriggerNames,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { retireHealthPeriodMarkerGuards } from './healthPeriodMarkerGuards';
import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { ensureHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { healthPeriodDependencyId } from './healthPeriodDependencies';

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
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS visit_question_period_question_deleted AFTER DELETE ON visit_questions BEGIN
    DELETE FROM agent_memory_records WHERE json_extract(record_json, '$.meta.memoryKey') = 'visit-question-review:' || json_extract(OLD.payload_json, '$.appointmentId');
    DELETE FROM visit_question_periods WHERE question_id = OLD.id; END`);
  // Saved questions stay as saved when a health row that only falls inside
  // a cited period is added, edited, moved, deleted, corrected or logically
  // removed. Directly cited sources and an explicit question removal keep
  // their own paths. Runs on every opening: only triggers an earlier build
  // installed are dropped, so the schema cookie stays stable afterwards.
  await retireTriggerDefinitions(tx, [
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
export async function appendVisitQuestionPeriod(
  tx: SqlExecutor,
  questionId: string,
  source: VisitQuestionHealthContextSource,
) {
  const period = [
    questionId,
    source.scope.topic,
    localQueryTimestampKey(source.scope.window.fromInclusive),
    localQueryTimestampKey(source.scope.window.toExclusive),
  ];
  const saved = await tx.execute(
    'SELECT 1 FROM visit_question_periods WHERE question_id = ? AND topic = ? AND from_key = ? AND to_key = ?',
    period,
  );
  if (saved.rows.length) return;
  await tx.execute(
    'INSERT OR IGNORE INTO visit_question_periods (question_id, topic, from_key, to_key, dependency_id) VALUES (?, ?, ?, ?, ?)',
    [...period, healthPeriodDependencyId(source)],
  );
}
