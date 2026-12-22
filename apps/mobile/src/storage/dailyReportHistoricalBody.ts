import type { DailyReportContext } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import { dailyReportSupplementSources } from '../aiFeatures/integration/dailyReportSupplement';
import {
  dailyReportHistoricalBodies,
  historicalDailyBodyVisible,
} from './dailyReportHistoricalBodyQuery';
import { decodeSavedDailyReport } from './dailyReportSavedDecode';
import type { DailyReportLineage } from './dailyReportStorageTypes';
import { SAVED_REPORT_SOURCE_EDITS } from './savedReportSourceEdits';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import { visibleSummary } from './symptomSummaryQuarantine';

export async function setupDailyReportHistoricalBodies(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${dailyReportHistoricalBodies} (
    run_id TEXT PRIMARY KEY NOT NULL,
    identity_key TEXT NOT NULL,
    revision INTEGER NOT NULL,
    body_revision INTEGER NOT NULL,
    deletion_generation INTEGER NOT NULL,
    successor_run_id TEXT,
    successor_body_revision INTEGER
  ) WITHOUT ROWID`);
  // A destroyed endpoint is never reconstructed from a newer row or from a receipt.
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS daily_historical_body_deleted
    AFTER DELETE ON symptom_summary_runs BEGIN
    DELETE FROM ${dailyReportHistoricalBodies} WHERE run_id=OLD.id OR successor_run_id=OLD.id;
  END`);
  // The explicit invalidation command UPSERTs the ancestry marker. Ordinary
  // supersession still inserts it once and does not use this UPDATE path.
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS daily_historical_body_invalidated
    AFTER UPDATE ON conversation_invalid_summaries BEGIN
    DELETE FROM ${dailyReportHistoricalBodies}
      WHERE run_id IN (OLD.id,NEW.id) OR successor_run_id IN (OLD.id,NEW.id);
  END`);
}

/** Only the exact closed dispatch plus canonical save authorizes receipt
 * issuance. A mixed, incomplete or historical lineage grants nothing. */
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

export async function recordDailyBodySupersession(
  tx: SqlExecutor,
  prior: string,
  successor: string,
  identity: string,
  priorRevision: number,
) {
  // Both peers must already have canonically committed closed inputs inside
  // this transaction, with the same identity and the immediate succession.
  const { rows } = await tx.execute(
    `SELECT v.revision FROM ${dailyReportHistoricalBodies} n
      JOIN ${summaryCatalogRevisions} v ON v.summary_id=n.run_id AND v.revision=n.body_revision
      WHERE n.run_id=? AND n.identity_key=? AND n.revision=? AND n.successor_run_id IS NULL
        AND n.deletion_generation=(SELECT deletions FROM health_context_generation WHERE singleton=1)`,
    [successor, identity, priorRevision + 1],
  );
  const stamp = rows[0]?.revision;
  if (typeof stamp !== 'number') return;
  await tx.execute(
    `UPDATE ${dailyReportHistoricalBodies} SET successor_run_id=?, successor_body_revision=?
    WHERE run_id=? AND identity_key=? AND revision=? AND successor_run_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries WHERE id=?)
    AND EXISTS (SELECT 1 FROM ${summaryCatalogRevisions} v
      WHERE v.summary_id=run_id AND v.revision=body_revision)
    AND deletion_generation=(SELECT deletions FROM health_context_generation WHERE singleton=1)`,
    [successor, stamp, prior, identity, priorRevision, prior],
  );
}

export async function readHistoricalDailyBody(
  tx: SqlExecutor,
  identity: { readonly id: string; readonly createdAt: string },
  current: () => boolean,
) {
  if (!current()) return null;
  const installed = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?,?,?)",
    [
      dailyReportHistoricalBodies,
      'health_context_generation',
      'conversation_invalid_summaries',
      SAVED_REPORT_SOURCE_EDITS,
    ],
  );
  if (!current() || installed.rows.length !== 4) return null;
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
