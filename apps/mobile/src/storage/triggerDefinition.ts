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
export async function replaceTriggerDefinition(tx: SqlExecutor, sql: string) {
  const name =
    /^CREATE TRIGGER(?: IF NOT EXISTS)? ([a-zA-Z_][a-zA-Z0-9_]*)\s/u.exec(
      sql,
    )?.[1];
  if (!name) throw new Error('Invalid app trigger definition.');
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
