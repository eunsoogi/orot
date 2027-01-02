import type { RecordRepository, SqlDatabase } from '@orot/storage';
import {
  noteCalendarImport,
  storeCalendarImportOff,
} from '../calendar/calendarImportSwitch';
import {
  resumeHealthImports,
  retireHealthImports,
} from '../healthkit/healthImportRetirement';
import { admitLocalDataClear } from '../localDataClear/admitLocalDataClear';
import { fenceClearedRecords } from '../localDataClear/clearedRecordFence';
import {
  everythingUnfinished,
  readUnfinishedClear,
  writeUnfinishedClear,
} from '../localDataClear/clearMarker';
import {
  finishLocalDataClear,
  type RemoveLocalDataFiles,
} from '../localDataClear/finishLocalDataClear';
import {
  notePendingAllFiles,
  whileClearingLocalData,
} from '../localDataClear/localDataClearActivity';
import {
  endMedicalDocumentDeletion,
  protectedMedicalDocumentSourceIds,
  retireDeletedMedicalDocumentSources,
  startMedicalDocumentDeletion,
} from '../medicalDocuments/medicalDocumentLifecycle';
import { suspendScreenReads } from '../storage/committedScreenRead';
import { forgetDerivedDatabaseKeys } from '../storage/derivedDatabaseKeys';
import { notifyLocalDataCleared } from '../storage/localDataClearEvents';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../storage/secureDatabase';
import { withStoredRecordsSeenDateRemoved } from '../storage/storedRecordsSeenDate';
import { settleStoppedDeletions } from './finishStoppedDeletions';
import { closeLocalAgentMemory } from './localAgentMemory';

export type AllLocalDataDeletionResult = {
  /** `pending`: the records are gone; some files or notifications go at the
   * next start.
   * `unsettled`: no file could be handled, so nothing may be saved until then. */
  readonly files: 'removed' | 'pending' | 'unsettled';
};

export interface AllLocalDataDeletionDependencies {
  /** Allows tests to run without the native module. */
  readonly removeFiles?: RemoveLocalDataFiles;
}

/**
 * Deletes everything the person saved and keeps settings and consent. It is
 * refused before any change while a recording, a voice call or a backup runs.
 *
 * Memory and records go in one transaction. The same transaction notes that
 * files are left, so a clear that the app cannot finish is finished when the
 * database opens again, before any screen or model reads it. A rejection
 * therefore always means that every record and file is still there.
 */
export async function removeAllLocalDataWithMemory(
  dependencies: AllLocalDataDeletionDependencies = {},
): Promise<AllLocalDataDeletionResult> {
  const unsavedIds = await admitLocalDataClear();
  return whileClearingLocalData(() =>
    withStoredRecordsSeenDateRemoved(() =>
      suspendScreenReads(() => removeAllLocalData(unsavedIds, dependencies)),
    ),
  );
}

async function removeAllLocalData(
  unsavedIds: readonly string[],
  { removeFiles }: AllLocalDataDeletionDependencies,
): Promise<AllLocalDataDeletionResult> {
  const [database, repository] = await Promise.all([
    openLocalAgentMemoryDatabase(),
    openLocalStorage(),
  ]);
  await settleStoppedDeletions();
  startMedicalDocumentDeletion();
  try {
    await deleteRecords(database, repository, unsavedIds);
    notePendingAllFiles(true);
    // From here on the records are gone, so nothing below is a failure.
    noteCalendarImport(true);
    forgetDerivedDatabaseKeys();
    retireDeletedMedicalDocumentSources(protectedMedicalDocumentSourceIds());
    closeLocalAgentMemory().catch(() => undefined);
    notifyLocalDataCleared();
    const files = await finishLocalDataClear(database, removeFiles).then(
      pending => (pending ? ('pending' as const) : ('removed' as const)),
      () => 'unsettled' as const,
    );
    return { files };
  } finally {
    endMedicalDocumentDeletion();
  }
}

async function deleteRecords(
  database: SqlDatabase,
  repository: Pick<RecordRepository, 'deleteAllLocalData'>,
  unsavedIds: readonly string[],
) {
  try {
    await repository.deleteAllLocalData(async transaction => {
      retireHealthImports();
      await fenceClearedRecords(transaction, unsavedIds);
      await writeUnfinishedClear(transaction, everythingUnfinished);
      await storeCalendarImportOff(transaction);
    });
  } catch (error) {
    // The commit can succeed although its answer is lost; the note tells.
    const committed = await readUnfinishedClear(database).then(
      unfinished => unfinished?.files === 'all',
      () => false,
    );
    if (committed) return;
    resumeHealthImports();
    throw error;
  }
}
