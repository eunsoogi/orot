import type { SqlDatabase, SqlExecutor } from '@orot/storage';

/**
 * Runs `work` alone on the connection: statements and transactions from the
 * rest of the app that arrive meanwhile wait until `work` settles, and work
 * already running finishes first. `executor` is valid only inside `work`.
 * Used for connection-wide state such as an attached database, which another
 * caller's transaction would otherwise capture or keep from detaching.
 *
 * The section has no timeout. Inside `work`, use only `executor`: awaiting
 * the guarded database itself, another section, or anything that does (such
 * as starting a backup) waits for this section to end and never settles.
 */
export type ExclusiveDatabaseSection = <T>(
  work: (executor: SqlExecutor) => Promise<T>,
) => Promise<T>;

const sections = new WeakMap<SqlDatabase, ExclusiveDatabaseSection>();

export function registerExclusiveDatabaseSection(
  database: SqlDatabase,
  section: ExclusiveDatabaseSection,
) {
  sections.set(database, section);
}

export function aliasExclusiveDatabaseSection(
  database: SqlDatabase,
  facade: SqlDatabase,
) {
  const section = sections.get(database);
  if (section) sections.set(facade, section);
}

/** The guarded connection's exclusive section, or undefined for any other
 * connection, which has no admission to hold. */
export function exclusiveDatabaseSection(
  database: SqlDatabase,
): ExclusiveDatabaseSection | undefined {
  return sections.get(database);
}

/** An executor that refuses statements once its section has ended, so a
 * stray late call can never bypass the admission. */
export function sectionExecutor(
  execute: SqlExecutor['execute'],
): SqlExecutor & { close(): void } {
  let open = true;
  return {
    execute: (query, parameters) => {
      if (!open)
        return Promise.reject(
          new Error('The exclusive database section has ended.'),
        );
      return execute(query, parameters);
    },
    close: () => {
      open = false;
    },
  };
}
