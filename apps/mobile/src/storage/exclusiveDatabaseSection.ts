import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { protectedSqlRead } from './guardedMutationBoundary';
import type { CopyEncryptedTo } from './officialDatabaseFacade';

export type SectionSqlExecutor = SqlExecutor & {
  copyEncryptedTo?: CopyEncryptedTo;
};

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
  work: (executor: SectionSqlExecutor) => Promise<T>,
) => Promise<T>;

const sections = new WeakMap<SqlDatabase, ExclusiveDatabaseSection>();
const sharedReads = new WeakMap<SqlDatabase, ExclusiveDatabaseSection>();

export function registerExclusiveDatabaseSection(
  database: SqlDatabase,
  section: ExclusiveDatabaseSection,
) {
  sections.set(database, section);
}

/** Share one admitted read slot across a short dependent SELECT sequence.
 * This is not an exclusive reservation or a transaction. */
export function registerSharedDatabaseReadSection(
  database: SqlDatabase,
  section: ExclusiveDatabaseSection,
) {
  sharedReads.set(database, section);
}

export function sharedDatabaseReadSection(database: SqlDatabase) {
  return sharedReads.get(database);
}

export function aliasDatabaseSections(
  database: SqlDatabase,
  facade: SqlDatabase,
) {
  const section = sections.get(database);
  if (section) sections.set(facade, section);
  const sharedRead = sharedReads.get(database);
  if (sharedRead) sharedReads.set(facade, sharedRead);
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
  copyEncryptedTo?: CopyEncryptedTo,
): SectionSqlExecutor & { close(): void } {
  let open = true;
  return {
    execute: (query, parameters) => {
      if (!open)
        return Promise.reject(
          new Error('The exclusive database section has ended.'),
        );
      return execute(query, parameters);
    },
    ...(copyEncryptedTo
      ? {
          copyEncryptedTo: target => {
            if (!open)
              return Promise.reject(
                new Error('The exclusive database section has ended.'),
              );
            return copyEncryptedTo(target);
          },
        }
      : {}),
    close: () => {
      open = false;
    },
  };
}

export async function runDatabaseSection<T>(
  work: (executor: SectionSqlExecutor) => Promise<T>,
  execute: SqlExecutor['execute'],
  readOnly = false,
  copyEncryptedTo?: CopyEncryptedTo,
): Promise<T> {
  const executor = sectionExecutor(
    (sql, binds) =>
      readOnly && !protectedSqlRead(sql)
        ? Promise.reject(
            new Error('A shared read section accepts only read statements.'),
          )
        : execute(sql, binds),
    readOnly ? undefined : copyEncryptedTo,
  );
  try {
    return await work(executor);
  } finally {
    executor.close();
  }
}
