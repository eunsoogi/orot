import type { SqlDatabase } from '@orot/storage';
import { openOverviewHealthSummaryStorage } from '../overviewHealthSummaryRead';

/** Replace the current artifact with an equivalent pre-checkpoint archive row. */
export async function seedLegacyOverviewHealthSummary(
  database: SqlDatabase,
  id: string,
  sessionId: string,
  version: number,
) {
  // An older protected archive committed the typed reference directly,
  // before request and completion checkpoints were persisted.
  const legacyId = 'synthetic-legacy-summary';
  await database.execute(
    `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
     SELECT ?, session_id, created_at, json_set(result_json, '$.id', ?)
     FROM conversation_artifacts WHERE id = ?`,
    [legacyId, legacyId, id],
  );
  await database.execute('DELETE FROM conversation_artifacts WHERE id = ?', [
    id,
  ]);
  const read = await openOverviewHealthSummaryStorage();
  expect((await read.newestSummary?.({ id: sessionId, version }))?.id).toBe(
    legacyId,
  );
}

/** Keep the exact linkage while making the backing summary ineligible. */
export async function quarantineOverviewHealthSummary(
  database: SqlDatabase,
  summaryId: string,
  {
    id,
    sessionId,
    version,
  }: { id: string; sessionId: string; version: number },
) {
  // Reproduce the shape a legacy-period quarantine can retain: the exact
  // conversation linkage survives, but the backing Summary is not eligible.
  await database.execute(
    "UPDATE summary_period_policy SET status = 'quarantined' WHERE summary_id = ?",
    [summaryId],
  );
  const read = await openOverviewHealthSummaryStorage();
  expect((await read.newestSummary?.({ id: sessionId, version }))?.id).toBe(id);
  const [row] = await read.readSessionPresentationMany(sessionId, version, [
    id,
  ]);
  expect(row?.id).toBe(id);
  expect(row?.status === 'complete' && row.healthSummary).toBeUndefined();
}
