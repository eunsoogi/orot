import { trackVisitQuestionRemovals } from './visitQuestionRemovalLog';
import { CURRENT_SCHEMA_VERSION } from '@orot/storage';
import { noteOverviewSchemaVersion } from './overviewReadTrace';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import {
  isRecordRepositoryForDatabase,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { installRecentManualNoteTapSchema } from './recentManualNoteTapSchema';
import { installRecentAgentMemoryTapSchema } from './recentAgentMemoryTapSchema';
import { installAuthoredMemoryRetirement } from './authoredMemoryRetirementSchema';
import { enrollCanonicalRetentionSchema } from './canonicalRetentionSchema';
import { initializeMemoryOnlyTempStore } from './memoryOnlyTempStore';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import { createSymptomSummaryStorage } from './symptomSummaryStorage';
import { setupVisitQuestionPeriods } from './visitQuestionPeriods';
import { bindProtectedLocalRepositories } from './workoutStepAnchorContract';

const CANONICAL_BUSY_TIMEOUT_MS = 120;

/** The keyed primary must finish app-level setup on the exact migrated facade
 * that created its repository. This is not a native readiness grant. */
export async function completeCanonicalLocalStorageSetup(
  database: SqlDatabase,
  repository: RecordRepository,
  current: () => boolean,
  repositoryCurrent = current,
  // Whether the connection is still the live owner, for the long-lived
  // removal tracking; the native startup hands it off on publication.
  ownerCurrent = repositoryCurrent,
  registerDailyRead?: (
    facade: SqlDatabase,
    cookie: () => number | undefined,
  ) => void,
): Promise<RecordRepository> {
  if (!isRecordRepositoryForDatabase(repository, database)) {
    throw new Error('The migrated repository belongs to a different owner.');
  }
  const assertCurrent = () => {
    if (!current()) throw new Error('The canonical database owner retired.');
  };
  assertCurrent();
  await database.transaction(async transaction => {
    assertCurrent();
    await setupVisitQuestionPeriods(transaction);
    await installAuthoredMemoryRetirement(transaction);
    await installRecentAgentMemoryTapSchema(transaction);
    assertCurrent();
    await installRecentManualNoteTapSchema(transaction);
    // If the scene retired while the transaction was held, do not first
    // commit the Visit bootstrap on an owner that can no longer be adopted.
    assertCurrent();
  });
  assertCurrent();
  // Saved Visit displays follow the question rows that commits remove.
  await trackVisitQuestionRemovals(database, ownerCurrent);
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
    );
    await summary.prepareRetentionGuards();
  } else {
    // Keep standalone adapters on their existing Summary bootstrap contract.
    await summary.list();
  }
  assertCurrent();
  // Give a separate connection's short commit lock a bounded chance to clear.
  // SQLite waits inside its existing dispatch; no new transaction or JS retry.
  await database.execute(`PRAGMA busy_timeout = ${CANONICAL_BUSY_TIMEOUT_MS}`);
  assertCurrent();
  await initializeMemoryOnlyTempStore(database);
  assertCurrent();
  // #3150: migrated by this startup; the native publication verifies it.
  // Summary and Possibility read through this owner's facade.
  noteOverviewSchemaVersion(database, CURRENT_SCHEMA_VERSION, () => [
    agentMemoryDatabaseFacade(database),
  ]);
  return bindProtectedLocalRepositories(
    repository,
    database,
    repositoryCurrent,
  );
}
