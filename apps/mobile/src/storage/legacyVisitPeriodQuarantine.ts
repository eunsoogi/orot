import { schemaInstalled } from './schemaInstalled';
import { rowsByKey, wantedKeys } from './rowsByKey';
import { visitGeneratedSourceCheck } from './visitGeneratedSourcePolicy';
import {
  appendVisitQuestionPeriods,
  setupVisitQuestionPeriods,
} from './visitQuestionPeriods';
import { VisitQuestionHealthContextSourceSchema } from '@orot/domain';
import { SavedVisitQuestionsReadError } from '../aiFeatures/integration/savedVisitQuestionCitation';
import { readStoredRecordsByIds } from '@orot/storage';
import type { RecordRepository, SqlExecutor } from '@orot/storage';
import type {
  VisitQuestion,
  VisitQuestionHealthContextSource,
} from '@orot/domain';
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
export const legacyVisitPeriodAvailable = async (
  tx: SqlExecutor,
  question: VisitQuestion,
) => (await listAvailableVisitPeriods(tx, [question])).has(question.id);

/** Which of these stored questions that is true for. The number of statements
 * does not depend on the number of questions, except that a question without a
 * stored decision needs one health report per cited period, once. */
export async function listAvailableVisitPeriods(
  tx: SqlExecutor,
  questions: readonly VisitQuestion[],
): Promise<ReadonlySet<string>> {
  if (!questions.length) return new Set();
  await setupVisitPeriodPolicy(tx);
  await appendVisitQuestionPeriods(
    tx,
    questions.flatMap(({ id, healthContextSources }) =>
      (healthContextSources ?? []).map(source => ({ questionId: id, source })),
    ),
  );
  const evaluated = await evaluateVisitPeriods(tx, questions);
  const decided = evaluated.filter(({ settled }) => !settled);
  if (decided.length)
    await tx.execute(
      `INSERT OR IGNORE INTO visit_period_policy
        SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?)`,
      [
        JSON.stringify(
          decided.map(({ id, revision, available }) => [
            id,
            revision,
            available ? 'current' : 'quarantined',
          ]),
        ),
      ],
    );
  return new Set(
    evaluated.flatMap(({ id, available }) => (available ? [id] : [])),
  );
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
async function evaluateVisitPeriods(
  tx: SqlExecutor,
  questions: readonly VisitQuestion[],
) {
  const parentsAvailable = visitGeneratedSourceCheck(
    tx,
    questions.flatMap(question => question.generatedArtifactSources ?? []),
  );
  const stored = rowsByKey(
    tx,
    questions.map(({ id }) => id),
    `SELECT question_id AS key, revision, status FROM visit_period_policy WHERE question_id IN (${wantedKeys})`,
  );
  const periodUnchanged = healthPeriodCheck(tx);
  const evaluated = [];
  for (const question of questions) {
    const { id } = question;
    const revision = fingerprint(question);
    if (!(await parentsAvailable(question.generatedArtifactSources))) {
      evaluated.push({ id, revision, available: false, settled: true });
      continue;
    }
    const policy = (await stored(id)).find(row => row.revision === revision);
    if (policy) {
      const available = policy.status === 'current';
      evaluated.push({ id, revision, available, settled: true });
      continue;
    }
    let available = true;
    for (const source of question.healthContextSources ?? [])
      if (!(await periodUnchanged(source))) available = false;
    evaluated.push({ id, revision, available, settled: false });
  }
  return evaluated;
}

/** Whether a cited period still gives the report that was cited. Each period is
 * calculated once, however many questions or answers cite it. */
export function healthPeriodCheck(tx: SqlExecutor) {
  const reports = new Map<string, ReturnType<typeof readHealthContextReport>>();
  return async (source: VisitQuestionHealthContextSource) => {
    const { topic, window } = source.scope;
    if (!['measurements', 'activity'].includes(topic)) return true;
    const key = JSON.stringify([topic, window]);
    const reading =
      reports.get(key) ?? readHealthContextReport(tx, window, [topic]);
    reports.set(key, reading);
    const report = await reading;
    return (
      report.deletionGeneration === source.deletionGeneration &&
      healthContextRevision(source.scope, report) === source.revision
    );
  };
}

/** Only the repository's matching persisted artifact can convey a current-policy decision. */
export const readVisitPeriodPolicy = (
  records: RecordRepository,
  question: VisitQuestion,
  currentReadOnly?: () => boolean,
) => visitPeriodPolicyReader(records, [question], currentReadOnly)(question);

const validPeriods = (question: VisitQuestion) =>
  question.healthContextSources!.every(
    source => VisitQuestionHealthContextSourceSchema.safeParse(source).success,
  );

/** The same decision for each question of a list, taken in one transaction when
 * the first is asked for. A question whose own data cannot be read must not
 * decide about the others, so after a failure each question is read alone. */
export function visitPeriodPolicyReader(
  records: RecordRepository,
  questions: readonly VisitQuestion[],
  currentReadOnly?: () => boolean,
) {
  const listed = questions.filter(
    question => question.healthContextSources?.length && validPeriods(question),
  );
  let together: Promise<ReadonlySet<string> | undefined> | undefined;
  return async (question: VisitQuestion) => {
    if (currentReadOnly?.() === false) return false;
    if (!question.healthContextSources?.length) return true;
    if (!validPeriods(question))
      throw new SavedVisitQuestionsReadError('invalid_question');
    if (listed.length > 1) {
      together ??= listCurrentVisitPeriods(
        records,
        listed,
        currentReadOnly,
      ).catch(() => undefined);
      const available = await together;
      if (available)
        return currentReadOnly?.() !== false && available.has(question.id);
    }
    return (
      await listCurrentVisitPeriods(records, [question], currentReadOnly)
    ).has(question.id);
  };
}

function listCurrentVisitPeriods(
  records: RecordRepository,
  questions: readonly VisitQuestion[],
  currentReadOnly?: () => boolean,
): Promise<ReadonlySet<string>> {
  return records.transaction(async (_writer, tx) => {
    if (!tx || currentReadOnly?.() === false) return new Set<string>();
    const rows = await readStoredRecordsByIds(
      tx,
      'visit_question',
      questions.map(({ id }) => id),
    );
    const stored = questions.flatMap(question => {
      const row = rows.get(question.id);
      return row && fingerprint(row) === fingerprint(question) ? [row] : [];
    });
    if (!currentReadOnly) return listAvailableVisitPeriods(tx, stored);
    const guarded: SqlExecutor = {
      execute(sql, bindings) {
        if (!currentReadOnly())
          throw new SavedVisitQuestionsReadError('unverifiable_legacy_period');
        return tx.execute(sql, bindings);
      },
    };
    const evaluated = await evaluateVisitPeriods(guarded, stored);
    return new Set(
      evaluated.flatMap(({ id, available }) =>
        currentReadOnly() && available ? [id] : [],
      ),
    );
  });
}
