import type { DailyReportContext } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import { dailyReportSupplementSources } from '../aiFeatures/integration/dailyReportSupplement';
import { decodeSavedDailyReport } from './dailyReportSavedDecode';
import type { DailyReportLineage } from './dailyReportStorageTypes';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import { visibleSummary } from './symptomSummaryQuarantine';

export const dailyReportHistoricalBodies = 'daily_report_historical_bodies';

export async function setupDailyReportHistoricalBodies(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${dailyReportHistoricalBodies} (
    run_id TEXT PRIMARY KEY NOT NULL,
    identity_key TEXT NOT NULL,
    revision INTEGER NOT NULL,
    body_revision INTEGER NOT NULL,
    deletion_generation INTEGER NOT NULL,
    successor_run_id TEXT
  ) WITHOUT ROWID`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS daily_historical_body_deleted
    AFTER DELETE ON symptom_summary_runs BEGIN
    DELETE FROM ${dailyReportHistoricalBodies} WHERE run_id = OLD.id;
  END`);
  // An explicit post-supersession invalidation uses an UPSERT update. That
  // single statement must retire the receipt without clearing ancestry.
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS daily_historical_body_revalidated_invalid
    AFTER UPDATE ON conversation_invalid_summaries BEGIN
    DELETE FROM ${dailyReportHistoricalBodies} WHERE run_id IN (OLD.id, NEW.id);
  END`);
}

/** Conservative first scope: retain only newly committed, full snapshots of
 * exact local measurement rows. Never infer absent Calendar/photo/meal/etc.
 * authority from a citation or from an old run's stored schema version. */
export async function recordDailyHistoricalBody({
  tx,
  runId,
  revision,
  context,
  lineage,
}: {
  tx: SqlExecutor;
  runId: string;
  revision: number;
  context: DailyReportContext;
  lineage: readonly DailyReportLineage[];
}) {
  const snapshot = context.sourceSnapshot;
  if (
    context.systemCalendar ||
    !lineage.length ||
    snapshot.records.length !== lineage.length ||
    lineage.some(
      row =>
        row.kind !== 'health_observation' ||
        row.localId !== row.recordId ||
        row.source === 'system_calendar' ||
        dailyReportSupplementSources.has(row.source),
    )
  )
    return;
  await tx.execute(
    `INSERT INTO ${dailyReportHistoricalBodies}
    (run_id, identity_key, revision, body_revision, deletion_generation)
    SELECT ?,?,?,revision,? FROM ${summaryCatalogRevisions} WHERE summary_id=?`,
    [runId, context.identity.key, revision, snapshot.deletionGeneration, runId],
  );
}

export async function historicalDailyBodyTableExists(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
    [dailyReportHistoricalBodies],
  );
  return rows.length === 1;
}

export async function recordDailyBodySupersession(
  tx: SqlExecutor,
  prior: string,
  successor: string,
  identity: string,
  priorRevision: number,
) {
  // Source or payload invalidation before replacement is not supersession.
  await tx.execute(
    `UPDATE ${dailyReportHistoricalBodies} SET successor_run_id=?
    WHERE run_id=? AND identity_key=? AND revision=? AND successor_run_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries WHERE id=?)
    AND EXISTS (SELECT 1 FROM ${summaryCatalogRevisions} v
      WHERE v.summary_id=run_id AND v.revision=body_revision)
    AND deletion_generation=(SELECT deletions FROM health_context_generation WHERE singleton=1)`,
    [successor, prior, identity, priorRevision, prior],
  );
}

/** Both listing and exact display use the same positive receipt. A mutation
 * ledger generation or revision never gets re-attested on read. */
export const historicalDailyBodyVisible = `EXISTS (
  SELECT 1 FROM ${dailyReportHistoricalBodies} b
  JOIN ${summaryCatalogRevisions} v ON v.summary_id=b.run_id AND v.revision=b.body_revision
  JOIN daily_report_revisions n ON n.run_id=b.successor_run_id AND n.identity_key=b.identity_key AND n.revision=b.revision+1
  JOIN health_context_generation g ON g.singleton=1 AND g.deletions=b.deletion_generation
  WHERE b.run_id=r.id AND b.identity_key=d.identity_key AND b.revision=d.revision
)`;

export async function readHistoricalDailyBody(
  tx: SqlExecutor,
  identity: { readonly id: string; readonly createdAt: string },
  current: () => boolean,
) {
  if (!current() || !(await historicalDailyBodyTableExists(tx)) || !current())
    return null;
  const row = (
    await tx.execute(
      `SELECT r.result_json, d.identity_key, d.revision
      FROM symptom_summary_runs r JOIN daily_report_revisions d ON d.run_id=r.id
      WHERE r.id=? AND r.created_at=? AND (${historicalDailyBodyVisible}) AND (${visibleSummary})`,
      [identity.id, identity.createdAt],
    )
  ).rows[0];
  if (
    !current() ||
    typeof row?.result_json !== 'string' ||
    typeof row.revision !== 'number'
  )
    return null;
  try {
    const decoded = decodeSavedDailyReport(
      JSON.parse(row.result_json),
      row.identity_key,
    );
    return (
      decoded && {
        ...decoded.checked,
        lineage: decoded.lineage,
        revision: row.revision,
        runId: identity.id,
      }
    );
  } catch {
    return null;
  }
}
