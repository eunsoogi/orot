import type { SqlExecutor } from '@orot/storage';

export const summaryCatalogRevisions = 'generated_summary_catalog_revisions';

export const summaryCatalogRevisionTableSql = `CREATE TABLE ${summaryCatalogRevisions} (
    summary_id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0)
  ) WITHOUT ROWID`;
const increment = (id: string, condition = '1') => `
    INSERT INTO ${summaryCatalogRevisions} (summary_id, revision)
    SELECT ${id},1 WHERE ${condition}
    ON CONFLICT(summary_id) DO UPDATE SET revision=revision+1;
  `;
export const summaryCatalogRevisionTriggers = (
  [
    ['INSERT', '', increment('NEW.id')],
    ['DELETE', '', increment('OLD.id')],
    [
      'UPDATE',
      'WHEN OLD.id IS NOT NEW.id OR OLD.created_at IS NOT NEW.created_at OR OLD.model_name IS NOT NEW.model_name OR OLD.result_json IS NOT NEW.result_json',
      increment('OLD.id') + increment('NEW.id', 'NEW.id IS NOT OLD.id'),
    ],
  ] as const
).map(([event, when, changes]) => ({
  name: `generated_catalog_summary_${event.toLowerCase()}`,
  // INSERT also fences REPLACE when SQLite omits its DELETE trigger.
  sql: `CREATE TRIGGER generated_catalog_summary_${event.toLowerCase()}
      AFTER ${event} ON symptom_summary_runs ${when} BEGIN ${changes} END`,
}));

/** Attach to the canonical summary schema transaction, not a browser/read.
 * Existing rows begin at revision zero without scanning or copying their bodies.
 * Deleted identities keep only their revision to prevent older receipts reviving. */
export async function setupSummaryCatalogRevisions(tx: SqlExecutor) {
  const schema = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
    [summaryCatalogRevisions],
  );
  if (schema.rows.length) return;
  await tx.execute(summaryCatalogRevisionTableSql);
  for (const trigger of summaryCatalogRevisionTriggers)
    await tx.execute(trigger.sql);
}

/** The untouched legacy row has *no* ledger entry. That is meaningful only
 * for the lifetime of the verified canonical table and all mutation triggers. */
export async function readCanonicalSummaryClock(tx: SqlExecutor) {
  const expected = new Map([
    [summaryCatalogRevisions, summaryCatalogRevisionTableSql],
    ...summaryCatalogRevisionTriggers.map(
      ({ name, sql }) => [name, sql] as const,
    ),
  ]);
  const { rows } = await tx.execute(
    `SELECT schema_version, name, sql FROM pragma_schema_version
     CROSS JOIN main.sqlite_master WHERE name IN (?,?,?,?)`,
    [...expected.keys()],
  );
  const schema = rows[0]?.schema_version;
  if (
    rows.length !== expected.size ||
    typeof schema !== 'number' ||
    !Number.isSafeInteger(schema) ||
    schema <= 0 ||
    !rows.every(
      row =>
        row.schema_version === schema &&
        typeof row.name === 'string' &&
        expected.get(row.name) === row.sql,
    )
  )
    return;
  return schema;
}
