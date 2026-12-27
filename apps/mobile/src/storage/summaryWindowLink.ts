import type { SqlExecutor } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import {
  isPeriodSummarySource,
  type SavedSymptomSummary,
} from '../diseaseHypotheses/savedSummaries';

export function missingWindow(ref: unknown) {
  return ref &&
    typeof ref === 'object' &&
    Object.keys(ref).length === 1 &&
    'summaryId' in ref &&
    typeof ref.summaryId === 'string'
    ? ref.summaryId
    : undefined;
}

// Preserve the original turn byte-for-byte. A link records only a receipt,
// never a body, a citation or a replacement period.
export async function windowLink(
  tx: SqlExecutor,
  raw: unknown,
  original: SavedSymptomSummary,
  version: number,
) {
  if (typeof raw !== 'string') return;
  const value = JSON.parse(raw);
  if (missingWindow(value?.healthSummary) !== original.id) return;
  const window = original.sources.find(isPeriodSummarySource)?.scope.window;
  if (!window) return;
  if (
    !(
      await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='standalone_summary_body_receipts'",
      )
    ).rows.length
  )
    return;
  const receipt = await tx.execute(
    'SELECT 1 FROM standalone_summary_body_receipts WHERE summary_id=? AND source_revision=0',
    [original.id],
  );
  if (!receipt.rows.length) return;
  const stamp = fingerprint([raw, version, original]);
  const exists = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='summary_window_links'",
  );
  const link = exists.rows.length
    ? (
        await tx.execute(
          'SELECT stamp,artifact_id,summary_id FROM summary_window_links WHERE artifact_id=? OR summary_id=?',
          [value.id, original.id],
        )
      ).rows[0]
    : undefined;
  if (
    link &&
    (link.stamp !== stamp ||
      link.artifact_id !== value.id ||
      link.summary_id !== original.id)
  )
    return;
  return {
    raw: JSON.stringify({
      ...value,
      healthSummary: { summaryId: original.id, window },
    }),
    stamp,
    persisted: !!link,
  };
}

/** A link ends with either saved result it joins. */
export async function setupSummaryWindowLinks(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS summary_window_links (artifact_id TEXT PRIMARY KEY NOT NULL,summary_id TEXT NOT NULL UNIQUE,stamp TEXT NOT NULL) WITHOUT ROWID',
  );
  for (const [table, key] of [
    ['conversation_artifacts', 'artifact_id'],
    ['symptom_summary_runs', 'summary_id'],
  ]) {
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS clear_window_link_${key} AFTER DELETE ON ${table}
      BEGIN DELETE FROM summary_window_links WHERE ${key}=OLD.id; END`);
  }
}

export async function saveWindowLink(
  tx: SqlExecutor,
  id: string,
  summaryId: string,
  stamp: string,
) {
  await setupSummaryWindowLinks(tx);
  await tx.execute('INSERT INTO summary_window_links VALUES(?,?,?)', [
    id,
    summaryId,
    stamp,
  ]);
}
