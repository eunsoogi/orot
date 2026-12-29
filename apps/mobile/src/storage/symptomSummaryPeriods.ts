import {
  healthPeriodTriggerNames,
  retireTriggerDefinitions,
} from './triggerDefinition';
import type { HealthContextReport } from '../healthEvidence/healthContext/types';
import { retireHealthPeriodMarkerGuards } from './healthPeriodMarkerGuards';
import { setupPeriodRecordMarks } from './periodRecordMarks';
import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import type { SavedPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import { ensureHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { readHealthContextReport } from '../healthEvidence/healthContext/reader';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { healthContextRevision } from '../healthEvidence/healthContext/scope';
import { persistedPeriodTopics } from './measurementPeriodTopic';

/** Period dependencies are bounded scopes, not thousands of raw IDs or retained deleted health values. */
export async function setupSummaryPeriods(tx: SqlExecutor) {
  await ensureHealthContextGeneration(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS symptom_summary_periods (summary_id TEXT NOT NULL REFERENCES symptom_summary_runs(id) ON DELETE CASCADE, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL, PRIMARY KEY(summary_id, topic, from_key, to_key))',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS symptom_summary_periods_scope ON symptom_summary_periods (topic, from_key, to_key)',
  );
  // Native SQLCipher connections may leave foreign_keys off. Purge dependencies in the same delete regardless.
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS summary_period_run_deleted AFTER DELETE ON symptom_summary_runs BEGIN
    DELETE FROM symptom_summary_periods WHERE summary_id = OLD.id; END`);
  // A saved Summary or daily report stays as saved when a health row that
  // only falls inside its period is deleted, moved or logically removed.
  // Directly cited sources keep their own deletion triggers.
  await retireTriggerDefinitions(tx, [
    ...healthPeriodTriggerNames('summary_period_deleted_', ['']),
    ...healthPeriodTriggerNames('summary_period_moved_', ['']),
  ]);
  await retireHealthPeriodMarkerGuards(tx, 'summary_period_logical');
  await setupPeriodRecordMarks(tx, 'generated_summary');
}

/** Recalculate within the caller's write transaction; deletion/replacement cannot race the derived result insert. */
export async function assertSummaryPeriodCurrent(
  tx: SqlExecutor,
  source: SavedPeriodSummarySource,
  requireGeneration = true,
) {
  const report = await readHealthContextReport(tx, source.scope.window, [
    source.scope.topic,
  ]);
  assertSummaryPeriodReport(source, report, requireGeneration);
}

/** Compare every retained source against the exact report, never a cached validity token. */
export function assertSummaryPeriodReport(
  source: SavedPeriodSummarySource,
  report: HealthContextReport,
  requireGeneration: boolean,
) {
  if (
    (requireGeneration &&
      report.deletionGeneration !== source.deletionGeneration) ||
    healthContextRevision(source.scope, report) !== source.revision
  )
    throw new RetainedSourceInvalidError(
      'The cited health period changed before saving.',
    );
}

export async function appendSummaryPeriod(
  tx: SqlExecutor,
  id: string,
  source: SavedPeriodSummarySource,
) {
  const from = localQueryTimestampKey(source.scope.window.fromInclusive);
  const to = localQueryTimestampKey(source.scope.window.toExclusive);
  for (const topic of persistedPeriodTopics(
    source.scope,
    source.measurementKinds,
  )) {
    await tx.execute(
      'INSERT OR IGNORE INTO symptom_summary_periods (summary_id, topic, from_key, to_key) VALUES (?, ?, ?, ?)',
      [id, topic, from, to],
    );
  }
}
