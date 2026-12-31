import { trackVisitQuestionRemovals } from './visitQuestionRemovalLog';
import { CURRENT_SCHEMA_VERSION } from '@orot/storage';
import { noteOverviewSchemaVersion } from './overviewReadTrace';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import {
  installAgentMemorySchema,
  markCanonicalAgentMemorySchemaCommitted,
} from './agentMemorySchema';
import {
  isRecordRepositoryForDatabase,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { completeSavedMemorySources } from './savedMemorySourceSetup';
import { skipInstalledDefinitions } from './schemaCatalogCache';
import {
  carryTriggerDefinitions,
  preloadSchemaCatalog,
  resumeTriggerDefinitions,
} from './triggerDefinition';
import { setupRecentCatalogMutationReceipt } from './recentCatalogMutationReceipt';
import { installFirstWriteSchema } from './firstWriteSchema';
import { setupLegacySymptomPending } from './legacySymptomPendingSchema';
import { installRecentSummaryIndex } from './recentSummaryCatalogIndex';
import { installRecentManualNoteTapSchema } from './recentManualNoteTapSchema';
import { installRecentAgentMemoryTapSchema } from './recentAgentMemoryTapSchema';
import { installAuthoredMemoryRetirement } from './authoredMemoryRetirementSchema';
import { eraseEarlierRetiredAgentMemories } from './agentMemoryTextErasure';
import { enrollCanonicalRetentionSchema } from './canonicalRetentionSchema';
import { initializeMemoryOnlyTempStore } from './memoryOnlyTempStore';
import type { RetentionAdmission } from './publishedRetentionAdmission';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import { createSymptomSummaryStorage } from './symptomSummaryStorage';
import { installRecentVisitStampIndex } from './recentVisitStampSchema';
import { installRecentVisitIndex } from './recentVisitCatalogIndex';
import { installRecentManualIndex } from './recentManualCatalogIndex';
import { setupVisitQuestionPeriods } from './visitQuestionPeriods';
import { setupVisitPeriodPolicy } from './legacyVisitPeriodQuarantine';
import { setupOfficialVisitPeriodPolicy } from './legacyOfficialVisitPeriodQuarantine';
import { createResearchArtifactStorage } from './researchArtifactStorage';
import { bindProtectedLocalRepositories } from './workoutStepAnchorContract';

import { localDatabaseCommitWaitSql } from './localDatabaseCommitWait';

/** Research storage owns its schema and creates it on first use, which would
 * refuse every saved report listed before that. Install it once, before any
 * listing. Later launches keep its guards current with the conversation schema. */
async function installMissingResearchSchema(database: SqlDatabase) {
  const { rows } = await database.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='research_period_policy'",
  );
  if (!rows.length)
    await createResearchArtifactStorage(database).currentGeneration();
}

/** The keyed primary must finish app-level setup on the exact migrated facade
 * that created its repository. This is not a native readiness grant. */
export async function completeCanonicalLocalStorageSetup(
  database: SqlDatabase,
  repository: RecordRepository,
  current: () => boolean,
  repositoryCurrent = current,
  removalOwner?: {
    canDrain(): boolean;
    registerStop(stop: () => void): void;
  },
  registerDailyRead?: (
    facade: SqlDatabase,
    cookie: () => number | undefined,
  ) => void,
  readmitRetention?: () => Promise<RetentionAdmission | undefined>,
): Promise<RecordRepository> {
  if (!isRecordRepositoryForDatabase(repository, database)) {
    throw new Error('The migrated repository belongs to a different owner.');
  }
  const assertCurrent = () => {
    if (!current()) throw new Error('The canonical database owner retired.');
  };
  assertCurrent();
  let carryTriggers = () => {};
  await database.transaction(async native => {
    assertCurrent();
    const transaction = skipInstalledDefinitions(native);
    await preloadSchemaCatalog(transaction);
    await installAgentMemorySchema(transaction);
    // The common stopped-deletion scan needs this table before any owner is published.
    await setupLegacySymptomPending(transaction);
    await setupVisitQuestionPeriods(transaction);
    await setupVisitPeriodPolicy(transaction);
    await setupOfficialVisitPeriodPolicy(transaction);
    await installAuthoredMemoryRetirement(transaction);
    await installRecentAgentMemoryTapSchema(transaction);
    assertCurrent();
    await installRecentManualNoteTapSchema(transaction);
    // If the scene retired while the transaction was held, do not first
    // commit the Visit bootstrap on an owner that can no longer be adopted.
    assertCurrent();
    carryTriggers = carryTriggerDefinitions(database, transaction);
  });
  carryTriggers();
  assertCurrent();
  await installMissingResearchSchema(database);
  assertCurrent();
  // Install while the native handle is still private. Only an adopted
  // repository may drain this connection-local trigger's committed log.
  const stopRemovalTracking = await trackVisitQuestionRemovals(
    database,
    removalOwner?.canDrain ?? repositoryCurrent,
    removalOwner?.canDrain,
  );
  try {
    removalOwner?.registerStop(stopRemovalTracking);
    assertCurrent();
    // Install Visit and note metadata before capturing any protected tap cookie.
    // Source rows themselves are backfilled only after owner publication.
    let carryAfterRecent = () => {};
    await database.transaction(async native => {
      assertCurrent();
      const tx = skipInstalledDefinitions(native);
      resumeTriggerDefinitions(database, tx);
      await installRecentVisitStampIndex(tx);
      await installRecentVisitIndex(tx);
      await installRecentManualIndex(tx);
      assertCurrent();
      carryAfterRecent = carryTriggerDefinitions(database, tx);
    });
    carryAfterRecent();
    assertCurrent();
    const summary = createSymptomSummaryStorage(database);
    if (protectedDatabaseOwnerIdentity(database)) {
      enrollCanonicalRetentionSchema(
        database,
        current,
        registerDailyRead
          ? cookie =>
              registerDailyRead(agentMemoryDatabaseFacade(database), cookie)
          : undefined,
        // Also runs long after the startup, so it follows the admission of
        // each preparation instead of the opening check of this setup.
        async (tx, assertAdmitted) => {
          assertAdmitted();
          await installRecentSummaryIndex(tx);
          assertAdmitted();
          await setupRecentCatalogMutationReceipt(tx);
          assertAdmitted();
          await installFirstWriteSchema(tx);
        },
        readmitRetention,
      );
      await summary.prepareRetentionGuards();
      assertCurrent();
      // The guards above are now the current ones on this connection. A failed
      // cleanup rolls back and must not block opening; the next opening repeats it.
      await eraseEarlierRetiredAgentMemories(database).catch(() => undefined);
    } else {
      // Keep standalone adapters on their existing Summary bootstrap contract.
      await summary.list();
      await database.transaction(completeSavedMemorySources);
    }
    assertCurrent();
    // Give a separate connection's short commit lock a bounded chance to clear.
    // SQLite waits inside its existing dispatch; no new transaction or JS retry.
    await database.execute(localDatabaseCommitWaitSql);
    assertCurrent();
    await initializeMemoryOnlyTempStore(database);
    assertCurrent();
    // #3150: migrated by this startup; the native publication verifies it.
    // Summary and Possibility read through this owner's facade.
    noteOverviewSchemaVersion(database, CURRENT_SCHEMA_VERSION, () => [
      agentMemoryDatabaseFacade(database),
    ]);
    markCanonicalAgentMemorySchemaCommitted(database);
    return bindProtectedLocalRepositories(
      repository,
      database,
      repositoryCurrent,
    );
  } catch (error) {
    stopRemovalTracking();
    throw error;
  }
}
