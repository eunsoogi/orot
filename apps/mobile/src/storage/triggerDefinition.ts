import type { SqlExecutor } from '@orot/storage';

/** Install one app-owned trigger within the caller's setup transaction.
 *
 * A trigger whose stored definition already equals `sql` is left in place, so
 * rerunning an unchanged installer does not change SQLite's schema cookie.
 * Schema readiness (archive, canonical retention) is cached per cookie, and a
 * drop-and-recreate of identical triggers made every later setup check see a
 * new cookie and reinstall the whole retention schema during a response. Any
 * difference, including whitespace or an older guard, still replaces the
 * trigger in the same transaction. Never normalize bodies or cache readiness
 * here: only the exact stored SQL proves the installed guard is current. */
export async function replaceTriggerDefinition(
  tx: SqlExecutor,
  sql: string,
  invalidMessage = 'Invalid app trigger definition.',
) {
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
  const current = await tx.execute(
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
    [name],
  );
  if (current.rows.length === 1 && current.rows[0]?.sql === expected) return;
  await tx.execute(`DROP TRIGGER IF EXISTS ${name}`);
  await tx.execute(sql);
}

/** The same for a set of triggers, with one read for all stored definitions. */
export async function replaceTriggerDefinitions(
  tx: SqlExecutor,
  definitions: readonly string[],
) {
  const { rows } = await tx.execute(
    "SELECT sql FROM sqlite_master WHERE type = 'trigger'",
  );
  const stored = new Set(rows.map(row => row.sql));
  for (const sql of definitions)
    if (!stored.has(sql)) await replaceTriggerDefinition(tx, sql);
}

/** Remove app-owned triggers that an earlier build installed. Only triggers
 * that exist are dropped, so a database without them keeps its schema
 * cookie, and later openings change nothing. */
export async function retireTriggerDefinitions(
  tx: SqlExecutor,
  names: readonly string[],
) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN (SELECT value FROM json_each(?))",
    [JSON.stringify(names)],
  );
  for (const row of rows) {
    const name = String(row.name);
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
