import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { materialCatalogExclusions, readCatalog } from './catalog';
import type { GeneratedReportRow } from './types';

/** A swipe never grants authority: only exact, available catalog rows enter confirmation. */
export function canRemoveCatalogRow(row: GeneratedReportRow): boolean {
  if (row.unavailable || row.key !== `${row.origin}:${row.id}`) return false;
  if (row.origin === 'conversation') return row.kind === 'possibilities';
  if (!row.removalVersion) return false;
  return row.origin === 'summary'
    ? row.kind === 'possibilities' ||
        row.kind === 'health_summary' ||
        row.kind === 'daily_report'
    : row.origin === 'visit' && row.kind === 'visit_questions';
}

interface RemovalAuthority {
  readonly current: () => boolean;
  readonly confirmProtected: () => Promise<boolean>;
}

/** Re-read only catalog metadata. The selected reader and source bodies are deliberately not opened. */
async function exactRow(database: SqlExecutor, row: GeneratedReportRow) {
  const [current] = await readCatalog(
    database,
    undefined,
    false,
    undefined,
    1,
    { exact: row, forRemoval: true },
  );
  return Boolean(
    current &&
    current.origin !== 'memory' &&
    !current.unavailable &&
    current.origin === row.origin &&
    current.kind === row.kind &&
    current.id === row.id &&
    current.removalVersion === row.removalVersion,
  );
}

/** Invalidate only the changed appointment's old projection, even if its old membership later returns. */
async function guardVisitExclusions(tx: SqlExecutor) {
  for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
    const rows =
      event === 'UPDATE'
        ? ['OLD', 'NEW']
        : [event === 'INSERT' ? 'NEW' : 'OLD'];
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS generated_catalog_retire_visit_${event.toLowerCase()}
      AFTER ${event} ON visit_questions BEGIN
        DELETE FROM ${materialCatalogExclusions} WHERE row_key IN (${rows
          .map(
            row =>
              `CASE WHEN json_valid(${row}.payload_json) THEN 'visit:'||json_extract(${row}.payload_json,'$.appointmentId') END`,
          )
          .join(',')});
      END`);
  }
}

/** Revalidate the same artifact run or authored appointment group in the committed write.
 * Existing answers, saved reports, question records and the recent feed are not changed. */
export async function prepareOtherCatalogRemoval(
  database: SqlDatabase,
  row: GeneratedReportRow,
  authority: RemovalAuthority,
): Promise<(() => Promise<boolean>) | undefined> {
  if (
    row.origin === 'conversation' ||
    !row.removalVersion ||
    !canRemoveCatalogRow(row) ||
    !authority.current() ||
    !(await authority.confirmProtected()) ||
    !authority.current() ||
    !(await exactRow(database, row)) ||
    !authority.current()
  )
    return;
  const bindings = [row.key, row.createdAt, row.kind, row.removalVersion];
  let consumed = false;
  return async () => {
    if (consumed) return false;
    consumed = true;
    if (!authority.current()) return false;
    let inserted = false;
    const revoked = new Error('Generated material catalog owner was lost.');
    try {
      await database.transaction(async tx => {
        if (
          !(await authority.confirmProtected()) ||
          !authority.current() ||
          !(await exactRow(tx, row)) ||
          !authority.current()
        )
          return;
        await tx.execute(`CREATE TABLE IF NOT EXISTS ${materialCatalogExclusions} (
          row_key TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, kind TEXT NOT NULL,
          version TEXT NOT NULL
        )`);
        if (!authority.current()) throw revoked;
        if (row.origin === 'summary') {
          // Even the same ID/time cannot keep an exclusion after the original is removed.
          await tx.execute(`CREATE TRIGGER IF NOT EXISTS generated_catalog_retire_summary
            AFTER DELETE ON symptom_summary_runs BEGIN
              DELETE FROM ${materialCatalogExclusions} WHERE row_key='summary:'||OLD.id;
            END`);
        } else {
          await guardVisitExclusions(tx);
        }
        if (!authority.current()) throw revoked;
        const result = await tx.execute(
          `INSERT INTO ${materialCatalogExclusions} (row_key, created_at, kind, version)
           VALUES (?,?,?,?) ON CONFLICT(row_key) DO UPDATE SET
            created_at=excluded.created_at, kind=excluded.kind, version=excluded.version`,
          bindings,
        );
        if (!authority.current()) throw revoked;
        inserted = result.rowsAffected === 1;
      });
    } catch (error) {
      if (error !== revoked) throw error;
      return false;
    }
    return inserted;
  };
}
