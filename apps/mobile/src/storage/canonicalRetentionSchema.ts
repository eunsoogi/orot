import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import { setupConversationArtifactSchema } from './conversationArtifactSchema';
import { setupSummaryRetentionSchema } from './summaryRetentionSchema';

type Preparation = () => Promise<void>;

/** A Settings reader may handle this refusal without reviving the archive gate. */
export class CanonicalRetentionOwnerRetired extends Error {
  constructor() {
    super('The canonical retention owner retired.');
  }
}
const owners = new WeakMap<object, Preparation>();

/** Only the acknowledged installer transaction can certify a schema cookie. */
export async function readRetentionSchemaCookie(database: SqlExecutor) {
  const row = (await database.execute('PRAGMA schema_version')).rows;
  const value = row[0]?.schema_version;
  return row.length === 1 &&
    typeof value === 'number' &&
    Number.isSafeInteger(value)
    ? value
    : undefined;
}

export function canonicalRetentionPreparation(database: SqlDatabase) {
  const owner = protectedDatabaseOwnerIdentity(database);
  return owner ? owners.get(owner)?.() : undefined;
}

/** Summary and Archive share this schema, including each other's trigger
 * dependencies. Certify them only under the canonical owner's exact facade;
 * neither a deferred reader nor a fresh wrapper can independently claim it. */
export function enrollCanonicalRetentionSchema(
  database: SqlDatabase,
  current: () => boolean,
  publishReadOnlyCookie?: (cookie: () => number | undefined) => void,
  prepareRecentCatalog?: (tx: SqlExecutor) => Promise<void>,
) {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner || owners.has(owner))
    throw new Error('The canonical retention owner is not available.');
  let committed: number | undefined;
  let pending: Promise<void> | undefined;
  const assertCurrent = () => {
    if (!current() || protectedDatabaseOwnerIdentity(database) !== owner)
      throw new CanonicalRetentionOwnerRetired();
  };
  const observed = async (executor: SqlExecutor) => {
    assertCurrent();
    const version = await readRetentionSchemaCookie(executor);
    assertCurrent();
    if (version === undefined)
      throw new Error('The canonical retention schema version is unavailable.');
    return version;
  };

  // The separate presenter can inspect only the acknowledged schema cookie.
  publishReadOnlyCookie?.(() => committed);

  // Publish the in-flight operation before any caller can run either installer.
  owners.set(
    owner,
    () =>
      (pending ??= Promise.resolve()
        .then(async () => {
          if (
            committed !== undefined &&
            (await observed(database)) === committed
          )
            return;
          committed = undefined;
          assertCurrent();
          // Both own period checks can sort private values on this primary.
          await database.execute('PRAGMA temp_store = MEMORY');
          assertCurrent();
          let installed: number | undefined;
          await database.transaction(async tx => {
            assertCurrent();
            await setupSummaryRetentionSchema(tx);
            assertCurrent();
            await setupConversationArtifactSchema(tx);
            assertCurrent();
            // Recent metadata changes the same cookie used to authorize Daily reads.
            // Certify both in one exact protected install, never in a later transaction.
            await prepareRecentCatalog?.(tx);
            installed = await observed(tx);
          });
          // Do not certify a later schema, a rolled-back install, or a retired owner.
          if (
            installed === undefined ||
            (await observed(database)) !== installed
          )
            throw new Error(
              'The canonical retention schema changed during setup.',
            );
          committed = installed;
        })
        .finally(() => {
          pending = undefined;
        })),
  );
}
