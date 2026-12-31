import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { skipInstalledDefinitions } from './schemaCatalogCache';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import type { RetentionAdmission } from './publishedRetentionAdmission';
import { setupConversationArtifactSchema } from './conversationArtifactSchema';
import { setupSummaryRetentionSchema } from './summaryRetentionSchema';
import { resumeTriggerDefinitions } from './triggerDefinition';
import {
  preservesRetentionCatalog,
  readRetentionCatalog,
  type RetentionCatalog,
} from './canonicalRetentionCatalog';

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
 * neither a deferred reader nor a fresh wrapper can independently claim it.
 * `current` is the owner's opening check. Once it is spent, `readmit` can admit
 * one preparation at a time on the same connection; without it the owner stays
 * retired. */
export function enrollCanonicalRetentionSchema(
  database: SqlDatabase,
  current: () => boolean,
  publishReadOnlyCookie?: (cookie: () => number | undefined) => void,
  prepareRecentCatalog?: (
    transaction: SqlExecutor,
    assertAdmitted: () => void,
  ) => Promise<void>,
  readmit?: () => Promise<RetentionAdmission | undefined>,
) {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner || owners.has(owner))
    throw new Error('The canonical retention owner is not available.');
  let committed: number | undefined;
  let catalog: RetentionCatalog | undefined;
  let pending: Promise<void> | undefined;
  // Only `pending` uses it, so one preparation never borrows another's.
  let admission: RetentionAdmission | undefined;
  const assertCurrent = () => {
    if (
      !(current() || admission?.current()) ||
      protectedDatabaseOwnerIdentity(database) !== owner
    )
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
          if (!current()) admission = await readmit?.();
          assertCurrent();
          if (committed !== undefined) {
            const nextCookie = await observed(database);
            if (nextCookie === committed) return;
            if (catalog) {
              const nextCatalog = await readRetentionCatalog(database).catch(
                () => undefined,
              );
              if (
                nextCatalog?.schemaVersion === nextCookie &&
                preservesRetentionCatalog(
                  catalog,
                  nextCatalog,
                  nextCookie - committed,
                ) &&
                (await observed(database)) === nextCookie
              ) {
                committed = nextCookie;
                catalog = nextCatalog;
                return;
              }
            }
          }
          committed = undefined;
          catalog = undefined;
          assertCurrent();
          // Both own period checks can sort private values on this primary.
          await database.execute('PRAGMA temp_store = MEMORY');
          assertCurrent();
          let installed: number | undefined;
          let installedCatalog: RetentionCatalog | undefined;
          await database.transaction(async native => {
            assertCurrent();
            const tx = skipInstalledDefinitions(native);
            resumeTriggerDefinitions(database, tx);
            await setupSummaryRetentionSchema(tx);
            assertCurrent();
            await setupConversationArtifactSchema(tx);
            assertCurrent();
            // Recent metadata and retained reads share this acknowledged cookie.
            await prepareRecentCatalog?.(tx, assertCurrent);
            installedCatalog = await readRetentionCatalog(tx).catch(
              () => undefined,
            );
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
          catalog =
            installedCatalog?.schemaVersion === installed
              ? installedCatalog
              : undefined;
        })
        .finally(() => {
          admission?.dispose();
          admission = undefined;
          pending = undefined;
        })),
  );
}
