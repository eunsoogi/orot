import { schemaInstalled } from './schemaInstalled';
import { visitGeneratedSourcesAvailable } from './visitGeneratedSourcePolicy';
import {
  appendVisitQuestionPeriod,
  setupVisitQuestionPeriods,
} from './visitQuestionPeriods';
import { VisitQuestionHealthContextSourceSchema } from '@orot/domain';
import { SavedVisitQuestionsReadError } from '../aiFeatures/integration/savedVisitQuestionCitation';
import type { SqlExecutor } from '@orot/storage';
import type { VisitQuestion } from '@orot/domain';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { readHealthContextReport } from '../healthEvidence/healthContext/reader';
import { healthContextRevision } from '../healthEvidence/healthContext/scope';

/** Policy belongs to the exact persisted question, never to a caller-supplied period source.
 * Startup installs it so that checking the first question changes no schema.
 * Once installed this only reads: even a repeated CREATE IF NOT EXISTS counts
 * as a write and ends the unchanged-database proof a voice call sends under. */
export async function setupVisitPeriodPolicy(tx: SqlExecutor) {
  if (
    await schemaInstalled(tx, [
      'visit_period_policy',
      'visit_question_periods',
      'visit_period_policy_deleted',
    ])
  )
    return;
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS visit_period_policy (question_id TEXT NOT NULL, revision TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(question_id,revision))',
  );
  const tables = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='visit_question_periods'",
  );
  if (!tables.rows.length) await setupVisitQuestionPeriods(tx);
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS visit_period_policy_deleted AFTER DELETE ON visit_questions BEGIN DELETE FROM visit_period_policy WHERE question_id=OLD.id; END',
  );
}

export async function markCurrentVisitPeriod(
  tx: SqlExecutor,
  question: VisitQuestion,
) {
  await setupVisitPeriodPolicy(tx);
  await tx.execute(
    "INSERT OR IGNORE INTO visit_period_policy VALUES (?,?,'current')",
    [question.id, fingerprint(question)],
  );
}

/** An old missing contributor cannot be reconstructed from an unchanged aggregate.
 * Quarantine only the old artifact; later verified captures do not inherit its lifetime limit. */
export async function legacyVisitPeriodAvailable(
  tx: SqlExecutor,
  question: VisitQuestion,
) {
  await setupVisitPeriodPolicy(tx);
  for (const source of question.healthContextSources ?? [])
    await appendVisitQuestionPeriod(tx, question.id, source);
  const revision = fingerprint(question);
  const { available, settled } = await evaluateVisitPeriod(
    tx,
    question,
    revision,
  );
  if (settled) return available;
  await tx.execute('INSERT OR IGNORE INTO visit_period_policy VALUES (?,?,?)', [
    question.id,
    revision,
    available ? 'current' : 'quarantined',
  ]);
  return available;
}

/** Observe the exact stored status without setup, settlement or aggregate reads. */
export async function readStoredVisitPeriodStatus(
  tx: SqlExecutor,
  questionId: string,
  revision: string,
) {
  const policy = await tx.execute(
    'SELECT status FROM visit_period_policy WHERE question_id=? AND revision=?',
    [questionId, revision],
  );
  if (!policy.rows.length) return 'unsettled';
  return policy.rows[0]?.status === 'current' ? 'current' : 'closed';
}

/** The same evaluator is used by normal settlement and by the selected
 * recent detail, whose policy proof must never be changed by its own read. */
async function evaluateVisitPeriod(
  tx: SqlExecutor,
  question: VisitQuestion,
  revision: string,
) {
  if (
    !(await visitGeneratedSourcesAvailable(
      tx,
      question.generatedArtifactSources,
    ))
  )
    return { available: false, settled: true };
  const status = await readStoredVisitPeriodStatus(tx, question.id, revision);
  if (status !== 'unsettled')
    return { available: status === 'current', settled: true };
  let available = true;
  for (const source of question.healthContextSources ?? []) {
    if (!['measurements', 'activity'].includes(source.scope.topic)) continue;
    const report = await readHealthContextReport(tx, source.scope.window, [
      source.scope.topic,
    ]);
    if (
      report.deletionGeneration !== source.deletionGeneration ||
      healthContextRevision(source.scope, report) !== source.revision
    )
      available = false;
  }
  return { available, settled: false };
}

/** Only the repository's matching persisted artifact can convey a current-policy decision. */
export async function readVisitPeriodPolicy(
  records: import('@orot/storage').RecordRepository,
  question: VisitQuestion,
  currentReadOnly?: () => boolean,
) {
  if (currentReadOnly?.() === false) return false;
  if (!question.healthContextSources?.length) return true;
  if (
    question.healthContextSources.some(
      source =>
        !VisitQuestionHealthContextSourceSchema.safeParse(source).success,
    )
  )
    throw new SavedVisitQuestionsReadError('invalid_question');
  return records.transaction(async (writer, tx) => {
    if (!tx || currentReadOnly?.() === false) return false;
    const stored = await writer.get('visit_question', question.id);
    if (!stored || fingerprint(stored) !== fingerprint(question)) return false;
    if (!currentReadOnly) return legacyVisitPeriodAvailable(tx, stored);
    const guarded: SqlExecutor = {
      execute(sql, bindings) {
        if (!currentReadOnly())
          throw new SavedVisitQuestionsReadError('unverifiable_legacy_period');
        return tx.execute(sql, bindings);
      },
    };
    const result = await evaluateVisitPeriod(
      guarded,
      stored,
      fingerprint(stored),
    );
    return currentReadOnly() && result.available;
  });
}
