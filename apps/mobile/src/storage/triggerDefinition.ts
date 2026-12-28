import type { SqlExecutor } from '@orot/storage';
import { getOrCreateCatalog, readSchemaVersion } from './schemaCatalogCache';

export {
  carryTriggerDefinitions,
  preloadSchemaCatalog,
  readCatalogObjects,
  readCompleteCatalog,
  resumeTriggerDefinitions,
  type CatalogEntry,
} from './schemaCatalogCache';

/** A start asks for some 600 definitions, most other setups for one or two.
 * After this many single reads, one read brings all the others. */
const singleReads = 8;

/** The stored SQL of these triggers. While SQLite's schema version stays the
 * same, no definition is read twice in one transaction. The version is asked
 * every time, because any statement in between can have changed the schema. */
async function storedTriggers(tx: SqlExecutor, names: readonly string[]) {
  const version = await readSchemaVersion(tx);
  const stored = getOrCreateCatalog(tx, version);
  const { sql } = stored;
  const missing = names.filter(name => !sql.has(name));
  if (!missing.length || stored.complete) return sql;
  const all = stored.reads++ >= singleReads;
  const { rows } = await tx.execute(
    `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name ${all ? 'NOT IN' : 'IN'} (SELECT value FROM json_each(?))`,
    [JSON.stringify(all ? [...sql.keys()] : missing)],
  );
  for (const name of missing) sql.set(name, undefined);
  for (const row of rows) sql.set(String(row.name), String(row.sql));
  if (all) stored.complete = true;
  return sql;
}

function parseTrigger(sql: string, invalidMessage: string) {
  const name =
    /^CREATE TRIGGER(?: IF NOT EXISTS)? ([a-zA-Z_][a-zA-Z0-9_]*)\s/u.exec(
      sql,
    )?.[1];
  if (!name) throw new Error(invalidMessage);
  // SQLite omits this optional header clause from sqlite_master.sql.
  // Preserve all body whitespace and string literals, including meaningful spaces.
  const expected = sql.replace(
    /^CREATE TRIGGER IF NOT EXISTS /u,
    'CREATE TRIGGER ',
  );
  return { name, expected, sql };
}

/** Install one app-owned trigger within the caller's setup transaction.
 *
 * A trigger whose stored definition already equals `sql` is left in place, so
 * rerunning an unchanged installer does not change SQLite's schema cookie.
 * Schema readiness (archive, canonical retention) is cached per cookie, and a
 * drop-and-recreate of identical triggers made every later setup check see a
 * new cookie and reinstall the whole retention schema during a response. Any
 * difference, including whitespace or an older guard, still replaces the
 * trigger in the same transaction. Never normalize bodies or cache readiness
 * here: only the exact stored SQL, read at the current schema version, proves
 * the installed guard is current. */
export const replaceTriggerDefinition = (
  tx: SqlExecutor,
  sql: string,
  invalidMessage?: string,
) => replaceTriggerDefinitions(tx, [sql], invalidMessage);

/** The same for a set of triggers, with one look at the stored definitions. */
export async function replaceTriggerDefinitions(
  tx: SqlExecutor,
  definitions: readonly string[],
  invalidMessage = 'Invalid app trigger definition.',
) {
  const triggers = definitions.map(sql => parseTrigger(sql, invalidMessage));
  const stored = await storedTriggers(
    tx,
    triggers.map(({ name }) => name),
  );
  for (const { name, expected, sql } of triggers) {
    if (stored.get(name) === expected) continue;
    await tx.execute(`DROP TRIGGER IF EXISTS ${name}`);
    await tx.execute(sql);
  }
}

/** Remove app-owned triggers that an earlier build installed. Only triggers
 * that exist are dropped, so a database without them keeps its schema
 * cookie, and later openings change nothing. */
export async function retireTriggerDefinitions(
  tx: SqlExecutor,
  names: readonly string[],
) {
  const stored = await storedTriggers(tx, names);
  for (const name of new Set(names)) {
    if (stored.get(name) === undefined) continue;
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/u.test(name))
      throw new Error('Invalid app trigger name.');
    await tx.execute(`DROP TRIGGER IF EXISTS ${name}`);
  }
}

/** Names of an earlier build's per-health-table period triggers. */
export function healthPeriodTriggerNames(
  prefix: string,
  suffixes: readonly string[],
) {
  return HEALTH_PERIOD_TABLES.flatMap(table =>
    suffixes.map(suffix => `${prefix}${table}${suffix}`),
  );
}

const HEALTH_PERIOD_TABLES = [
  'health_observations',
  'medication_definitions',
  'medication_assertions',
  'dose_events',
  'symptom_entries',
] as const;
