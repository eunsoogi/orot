import type { SqlExecutor } from '@orot/storage';
import {
  recentCatalogMutationEvents,
  recentCatalogMutationTableSql,
  readRecentCatalogMutationReceipt,
} from './recentCatalogMutationReceipt';
import {
  proveDerivedCounterCatalog,
  type DerivedCounter,
} from './scopedDerivedMutationCounter';
export const recentCounterTable = 'recent_catalog_revision_v1';
export const recentCounterAudit = 'orot_scope_recent_catalog';
export async function proveScopedRecentCatalog(
  tx: SqlExecutor,
): Promise<DerivedCounter | undefined> {
  const receipt = await readRecentCatalogMutationReceipt(tx);
  if (!receipt || receipt.revision < 0) return;
  const definition = await tx.execute(
    "SELECT sql FROM main.sqlite_master WHERE type='table' AND name=?",
    [recentCounterTable],
  );
  if (
    definition.rows.length !== 1 ||
    definition.rows[0]?.sql !==
      recentCatalogMutationTableSql.replace(' IF NOT EXISTS ', ' ')
  )
    return;
  const tables = await tx.execute(
    "SELECT name FROM main.sqlite_master WHERE type='table'",
  );
  const events = recentCatalogMutationEvents(
    new Set(tables.rows.map(row => row.name)),
  ).map(e => ({ ...e, increments: [1] }));
  const spec: DerivedCounter = {
    table: recentCounterTable,
    audit: recentCounterAudit,
    fields: [{ name: 'revision', allowed: [1] }],
    events,
  };
  return (await proveDerivedCounterCatalog(tx, spec)) ? spec : undefined;
}
