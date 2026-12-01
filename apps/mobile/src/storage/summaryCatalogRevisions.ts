import type { SqlExecutor } from '@orot/storage';

export const summaryCatalogRevisions = 'generated_summary_catalog_revisions';

/** Attach to the canonical summary schema transaction, not a browser/read.
 * Existing rows begin at revision zero without scanning or copying their bodies.
 * Deleted identities keep only their revision to prevent older receipts reviving. */
export async function setupSummaryCatalogRevisions(tx: SqlExecutor) {
  const schema = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
    [summaryCatalogRevisions],
  );
  if (schema.rows.length) return;
  await tx.execute(`CREATE TABLE ${summaryCatalogRevisions} (
    summary_id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0)
  ) WITHOUT ROWID`);
  const increment = (id: string, condition = '1') => `
    INSERT INTO ${summaryCatalogRevisions} (summary_id, revision)
    SELECT ${id},1 WHERE ${condition}
    ON CONFLICT(summary_id) DO UPDATE SET revision=revision+1;
  `;
  for (const [event, when, changes] of [
    ['INSERT', '', increment('NEW.id')],
    ['DELETE', '', increment('OLD.id')],
    [
      'UPDATE',
      'WHEN OLD.id IS NOT NEW.id OR OLD.created_at IS NOT NEW.created_at OR OLD.model_name IS NOT NEW.model_name OR OLD.result_json IS NOT NEW.result_json',
      increment('OLD.id') + increment('NEW.id', 'NEW.id IS NOT OLD.id'),
    ],
  ] as const) {
    // INSERT also fences REPLACE when SQLite omits its DELETE trigger.
    await tx.execute(`CREATE TRIGGER generated_catalog_summary_${event.toLowerCase()}
      AFTER ${event} ON symptom_summary_runs ${when} BEGIN ${changes} END`);
  }
}
