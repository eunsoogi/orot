import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readRetentionSchemaCookie } from './canonicalRetentionSchema';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';

export interface PreinstalledSchemaProof {
  /** Exact table/trigger/index names that must all exist in main.sqlite_master. */
  readonly names: readonly string[];
  /** Optional check on the stored SQL definitions (e.g. upgraded trigger bodies). */
  readonly verify?: (definitions: ReadonlyMap<string, string>) => boolean;
}

async function hasPreinstalledSchema(
  database: SqlDatabase,
  proof: PreinstalledSchemaProof,
): Promise<boolean> {
  try {
    const placeholders = proof.names.map(() => '?').join(', ');
    const { rows } = await database.execute(
      `SELECT name, sql FROM main.sqlite_master WHERE name IN (${placeholders})`,
      [...proof.names],
    );
    if (rows.length !== proof.names.length) return false;
    if (!proof.verify) return true;
    const definitions = new Map<string, string>();
    for (const row of rows) {
      if (typeof row.name !== 'string' || typeof row.sql !== 'string')
        return false;
      definitions.set(row.name, row.sql);
    }
    return proof.verify(definitions);
  } catch {
    return false;
  }
}

/**
 * Reuse an idempotent schema installer while SQLite's main schema cookie is
 * unchanged on the same database owner/connection. When the cookie is absent
 * (cold reopen) or moved by another module's DDL, a read-only sqlite_master
 * proof avoids redundant write transactions if every required object already
 * exists; any missing or outdated object reruns the full installer transaction.
 */
export function cachedSchemaInstaller(
  install: (sql: SqlExecutor) => Promise<void>,
  proof?: PreinstalledSchemaProof,
) {
  const installed = new WeakMap<object, number>();
  return async (database: SqlDatabase): Promise<void> => {
    const owner = protectedDatabaseOwnerIdentity(database) ?? database;
    const certified = installed.get(owner);
    const current = await readRetentionSchemaCookie(database).catch(
      () => undefined,
    );
    if (certified !== undefined && current === certified) return;
    installed.delete(owner);
    if (proof && (await hasPreinstalledSchema(database, proof))) {
      const verified = await readRetentionSchemaCookie(database).catch(
        () => undefined,
      );
      if (verified !== undefined && verified === current) {
        installed.set(owner, verified);
        return;
      }
      if (verified === undefined) return;
    }
    let cookie: number | undefined;
    await database.transaction(async sql => {
      await install(sql);
      // Certify only the schema cookie committed by this transaction.
      cookie = await readRetentionSchemaCookie(sql);
    });
    if (cookie !== undefined) installed.set(owner, cookie);
  };
}
