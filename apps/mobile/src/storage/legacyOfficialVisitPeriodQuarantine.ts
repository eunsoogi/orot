import { schemaInstalled } from './schemaInstalled';
import { healthPeriodCheck } from './legacyVisitPeriodQuarantine';
import { rowsByKey, wantedKeys } from './rowsByKey';
import { visitGeneratedSourceCheck } from './visitGeneratedSourcePolicy';
import { VisitQuestionSchema, type VisitQuestionRecord } from '@orot/domain';
import { readVisitQuestionRevision, type SqlExecutor } from '@orot/storage';
import {
  fingerprint,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';

/** Startup installs this so that checking the first record changes no schema.
 * Once installed this only reads, as `setupVisitPeriodPolicy` does. */
export async function setupOfficialVisitPeriodPolicy(tx: SqlExecutor) {
  if (
    await schemaInstalled(tx, [
      'official_visit_period_policy',
      'official_visit_period_policy_deleted',
    ])
  )
    return;
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS official_visit_period_policy (record_id TEXT NOT NULL, revision TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(record_id,revision))',
  );
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS official_visit_period_policy_deleted AFTER DELETE ON visit_question_records BEGIN DELETE FROM official_visit_period_policy WHERE record_id=OLD.id; END',
  );
}

/** Official-record snapshots have their own policy identity; an unrelated parent or
 * an opaque source object cannot promote a legacy official record into trusted evidence. */
export const officialVisitPeriodAvailable = async (
  tx: SqlExecutor,
  record: VisitQuestionRecord,
) => (await listAvailableOfficialPeriods(tx, [record])).has(record.id);

/** Which of these official records that is true for. Only a record without a
 * stored decision needs reads of its own, once. */
export async function listAvailableOfficialPeriods(
  tx: SqlExecutor,
  records: readonly VisitQuestionRecord[],
): Promise<ReadonlySet<string>> {
  if (!records.length) return new Set();
  await setupOfficialVisitPeriodPolicy(tx);
  const parentsAvailable = visitGeneratedSourceCheck(
    tx,
    records.flatMap(record =>
      (record.questionSources ?? []).flatMap(
        snapshot => snapshot.generatedArtifactSources ?? [],
      ),
    ),
  );
  const stored = rowsByKey(
    tx,
    records.map(({ id }) => id),
    `SELECT record_id AS key, revision, status FROM official_visit_period_policy WHERE record_id IN (${wantedKeys})`,
  );
  const periodUnchanged = healthPeriodCheck(tx);
  const current = new Set<string>();
  const decided: string[][] = [];
  for (const record of records) {
    const snapshots = record.questionSources ?? [];
    let available = true;
    for (const { generatedArtifactSources } of snapshots)
      available &&= await parentsAvailable(generatedArtifactSources);
    if (!available) continue;
    const revision = fingerprint(record);
    const policy = (await stored(record.id)).find(
      row => row.revision === revision,
    );
    if (policy) available = policy.status === 'current';
    else {
      const periods = snapshots
        .flatMap(snapshot => snapshot.healthContextSources ?? [])
        .filter(source =>
          ['measurements', 'activity'].includes(source.scope.topic),
        );
      if (periods.length && !(await hasVerifiedParent(tx, record)))
        for (const source of periods)
          if (!(await periodUnchanged(source))) available = false;
      decided.push([
        record.id,
        revision,
        available ? 'current' : 'quarantined',
      ]);
    }
    if (available) current.add(record.id);
  }
  if (decided.length)
    await tx.execute(
      `INSERT OR IGNORE INTO official_visit_period_policy
        SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?)`,
      [JSON.stringify(decided)],
    );
  return current;
}

async function hasVerifiedParent(tx: SqlExecutor, record: VisitQuestionRecord) {
  const exists = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='visit_period_policy'",
  );
  if (!exists.rows.length) return false;
  const raw = await tx.execute(
    'SELECT payload_json FROM visit_questions WHERE id=?',
    [record.questionId],
  );
  if (typeof raw.rows[0]?.payload_json !== 'string') return false;
  const parsed = VisitQuestionSchema.safeParse(
    JSON.parse(raw.rows[0].payload_json),
  );
  if (
    !parsed.success ||
    (await readVisitQuestionRevision(tx, record.questionId)) !==
      record.questionRevision
  )
    return false;
  const parent = parsed.data;
  const policy = await tx.execute(
    'SELECT status FROM visit_period_policy WHERE question_id=? AND revision=?',
    [parent.id, fingerprint(parent)],
  );
  if (policy.rows[0]?.status !== 'current') return false;
  const expected = stableJson({
    ...(parent.healthContextSources
      ? { healthContextSources: parent.healthContextSources }
      : {}),
    ...(parent.generatedArtifactSources
      ? { generatedArtifactSources: parent.generatedArtifactSources }
      : {}),
  });
  return (record.questionSources ?? []).every(
    snapshot => stableJson(snapshot) === expected,
  );
}
