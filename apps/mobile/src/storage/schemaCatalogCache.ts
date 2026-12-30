import type { SqlDatabase, SqlExecutor } from '@orot/storage';

export type CatalogEntry = {
  readonly type: string;
  readonly name: string;
  readonly table: string;
  readonly rootPage: number;
  readonly sql: string | null;
};

export type StoredCatalog = {
  readonly version: number;
  /** Exact stored SQL of each trigger by name; undefined when absent. */
  readonly sql: Map<string, string | undefined>;
  /** Full `main.sqlite_master` entries by name when `catalogComplete` is true. */
  readonly entries: Map<string, CatalogEntry>;
  duplicateName: boolean;
  catalogComplete: boolean;
  complete: boolean;
  reads: number;
};

/** Definitions already read, per transaction. A rollback can bring an earlier
 * schema version back with other content, so nothing outlives its transaction
 * unless `carryTriggerDefinitions` hands it on after the commit. */
const known = new WeakMap<SqlExecutor, StoredCatalog>();
const committed = new WeakMap<SqlDatabase, StoredCatalog>();

export async function readSchemaVersion(tx: SqlExecutor) {
  const { rows } = await tx.execute('PRAGMA schema_version');
  const version = rows[0]?.schema_version;
  return typeof version === 'number' && Number.isSafeInteger(version)
    ? version
    : undefined;
}

export function getOrCreateCatalog(
  tx: SqlExecutor,
  version: number | undefined,
): StoredCatalog {
  let stored = known.get(tx);
  if (!stored || stored.version !== version) {
    stored = {
      version: version ?? NaN,
      sql: new Map(),
      entries: new Map(),
      duplicateName: false,
      catalogComplete: false,
      complete: false,
      reads: 0,
    };
    known.set(tx, stored);
  }
  return stored;
}

/** Read the full `main.sqlite_master` catalog once at the start of canonical
 * storage setup so every trigger, tap-schema, quantity-day, and retention
 * catalog check shares the same schema-version-checked snapshot. */
export async function preloadSchemaCatalog(tx: SqlExecutor): Promise<void> {
  const { rows } = await tx.execute(
    'SELECT type, name, tbl_name, rootpage, sql, schema_version FROM main.sqlite_master CROSS JOIN pragma_schema_version',
  );
  const version = rows[0]?.schema_version;
  if (typeof version !== 'number' || !Number.isSafeInteger(version)) return;
  const stored: StoredCatalog = {
    version,
    sql: new Map(),
    entries: new Map(),
    duplicateName: false,
    catalogComplete: true,
    complete: true,
    reads: 0,
  };
  for (const row of rows) {
    if (
      row.schema_version !== version ||
      typeof row.type !== 'string' ||
      typeof row.name !== 'string' ||
      typeof row.tbl_name !== 'string' ||
      typeof row.rootpage !== 'number' ||
      (row.sql !== null && typeof row.sql !== 'string')
    )
      return;
    if (stored.entries.has(row.name)) stored.duplicateName = true;
    stored.entries.set(row.name, {
      type: row.type,
      name: row.name,
      table: row.tbl_name,
      rootPage: row.rootpage,
      sql: row.sql,
    });
    if (row.type === 'trigger') stored.sql.set(row.name, row.sql ?? undefined);
  }
  known.set(tx, stored);
}

const conditionalDefinition =
  /^\s*(?:CREATE|DROP) (?:UNIQUE )?(TABLE|INDEX|TRIGGER) IF (NOT )?EXISTS (?:main\.)?([a-z_][a-z0-9_]*)\b/iu;

/** A start repeats some 700 `CREATE … IF NOT EXISTS` for objects that exist and
 * `DROP … IF EXISTS` for absent ones, one native round trip each. Within one
 * setup transaction the preloaded catalog already answers them. Any other
 * schema statement ends the shortcut, so SQLite decides again from there. */
export function skipInstalledDefinitions(tx: SqlExecutor): SqlExecutor {
  let verified: boolean | undefined;
  const wrapped: SqlExecutor = {
    async execute(sql, binds) {
      const [, type, create, name] = conditionalDefinition.exec(sql) ?? [];
      const stored = known.get(wrapped);
      if (
        name &&
        stored?.catalogComplete &&
        stored.entries.get(name)?.type === (create && type?.toLowerCase())
      ) {
        verified ??= (await readSchemaVersion(tx)) === stored.version;
        if (verified) return { rows: [], rowsAffected: 0 };
      }
      if (/^\s*(CREATE|DROP|ALTER)\b/iu.test(sql)) verified = false;
      return tx.execute(sql, binds);
    },
  };
  return wrapped;
}

/** Return matching catalog objects from the current transaction's validated
 * snapshot if `PRAGMA schema_version` still matches. Returns undefined when
 * no complete snapshot is active so callers fall back to a live SQL read. */
export async function readCatalogObjects(
  tx: SqlExecutor,
  names: readonly string[],
): Promise<
  | {
      readonly schemaVersion: number;
      readonly entries: readonly CatalogEntry[];
    }
  | undefined
> {
  const stored = known.get(tx);
  if (!stored?.catalogComplete) return undefined;
  const version = await readSchemaVersion(tx);
  if (version === undefined || stored.version !== version) return undefined;
  const entries: CatalogEntry[] = [];
  for (const name of new Set(names)) {
    const entry = stored.entries.get(name);
    if (entry) entries.push(entry);
  }
  return { schemaVersion: version, entries };
}

/** Return the full retention catalog from the current transaction's validated
 * snapshot if `PRAGMA schema_version` still matches, while always reading the
 * live `PRAGMA user_version` (which can change without bumping schema_version). */
export async function readCompleteCatalog(tx: SqlExecutor): Promise<
  | {
      readonly schemaVersion: number;
      readonly userVersion: number;
      readonly definitions: ReadonlyMap<string, CatalogEntry>;
    }
  | undefined
> {
  const stored = known.get(tx);
  if (
    !stored?.catalogComplete ||
    stored.duplicateName ||
    stored.entries.size === 0
  )
    return undefined;
  const { rows } = await tx.execute(
    'SELECT schema_version, user_version FROM pragma_schema_version CROSS JOIN pragma_user_version',
  );
  const version = rows[0]?.schema_version;
  const userVersion = rows[0]?.user_version;
  if (
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    typeof userVersion !== 'number' ||
    !Number.isSafeInteger(userVersion) ||
    stored.version !== version
  )
    return undefined;
  return {
    schemaVersion: version,
    userVersion,
    definitions: new Map(stored.entries),
  };
}

/** Hand the definitions read in a transaction of `database` to its next setup
 * transaction. Call the returned function only after the commit. */
export function carryTriggerDefinitions(
  database: SqlDatabase,
  tx: SqlExecutor,
) {
  const stored = known.get(tx);
  return () => {
    if (stored) committed.set(database, stored);
  };
}

/** Continue with what `carryTriggerDefinitions` handed on. The first look-up
 * still compares the schema version before it uses any of it. */
export function resumeTriggerDefinitions(
  database: SqlDatabase,
  tx: SqlExecutor,
) {
  const stored = committed.get(database);
  committed.delete(database);
  if (stored) known.set(tx, stored);
}
