import type { RecordRepository, SqlDatabase } from '@orot/storage';
import {
  activeLocalWork,
  isClearingLocalData,
} from '../localDataClear/localDataClearActivity';
import { expireConversationChanges } from '../storage/conversationChangeExpiry';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { readableRecordOwner } from '../storage/readableRecordList';
import {
  isDeletingSource,
  readStoppedDeletions,
  deletionRecordKey,
  type DeletionRecordKind,
  type StoppedLegacySymptomDeletion,
  type StoppedSourceDeletion,
} from '../storage/stoppedSourceDeletions';

export interface StoppedDeletionPorts {
  readonly open: () => Promise<RecordRepository>;
  readonly protection: typeof createNativeProtectedDataWitness;
  readonly finalizeLegacy?: (
    database: SqlDatabase,
    verify: () => void,
  ) => Promise<void>;
  /** Runs the existing deletion. `verify` throws once access is lost, also
   * inside the transaction that removes the rows. */
  readonly remove: (
    stopped: StoppedSourceDeletion | StoppedLegacySymptomDeletion,
    records: RecordRepository,
    verify: () => void,
  ) => Promise<unknown>;
}

/** Finishes deletions that the person confirmed and that stopped after their
 * marks were committed. It asks nothing and announces nothing. An item that
 * cannot be finished stays as it is until the next opening or a new deletion. */
export function createStoppedDeletionFinisher(ports: StoppedDeletionPorts) {
  let running: Promise<void> | undefined;
  let waiting = false;
  // A restored backup can bring an ID back, so the row itself is asked too.
  const finished = new Set<string>();

  function finish(records?: RecordRepository): Promise<void> {
    running ??= attempt(records)
      // The library lists what is left; its own read reports a real failure.
      .catch(() => undefined)
      .finally(() => {
        running = undefined;
      });
    return running;
  }

  async function attempt(opened?: RecordRepository) {
    const protection = ports.protection();
    // Without the lock signal nothing may be deleted on the app's own account.
    if (!protection || busy()) return;
    let lost = false;
    const stop = protection.subscribeToLoss(() => {
      lost = true;
    });
    const available = async () => {
      if (!lost && !(await protection.confirmAvailable())) lost = true;
      return !lost;
    };
    try {
      if (!(await available())) return;
      const records = opened ?? (await ports.open());
      const database = readableRecordOwner(records);
      if (!database) return;
      if (busy() || !(await available())) return;
      const verify = () => {
        if (lost) throw new Error('Protected data is unavailable.');
      };
      // Old conversation copies may expire even when Diet has already recovered.
      await expireConversationChanges(database, Date.now(), verify).catch(
        () => undefined,
      );
      try {
        await ports.finalizeLegacy?.(database, verify);
      } catch {
        await available();
      }
      if (busy() || lost) return;
      for (const item of await readStoppedDeletions(database)) {
        if (busy() || !(await available())) return;
        const kind: DeletionRecordKind =
          item.sourceKind === 'symptom_entry'
            ? 'symptom_entry'
            : 'source_record';
        if (isDeletingSource(item.id, kind)) continue;
        try {
          const removed = await ports.remove(item, records, verify);
          if (removed !== false) finished.add(deletionRecordKey(item.id, kind));
        } catch {
          // One item that cannot be removed must not keep the others.
          await available();
        }
      }
    } finally {
      stop();
      if (lost) resumeAfterUnlock(protection);
    }
  }

  function resumeAfterUnlock(
    protection: NonNullable<ReturnType<StoppedDeletionPorts['protection']>>,
  ) {
    if (waiting) return;
    waiting = true;
    const resume = () => {
      if (!waiting) return;
      waiting = false;
      stop();
      Promise.resolve(running)
        .then(() => finish())
        .catch(() => undefined);
    };
    const stop = protection.subscribeToLoss(() => {}, resume);
    // The unlock can come before the subscription.
    protection
      .confirmAvailable()
      .then(available => {
        if (available) resume();
      })
      .catch(() => undefined);
  }

  return {
    finish,
    /** The running attempt, if any. It never rejects. */
    running: () => running,
    /** Whether this process finished the deletion of this item. */
    finished: (id: string, kind: DeletionRecordKind) =>
      finished.has(deletionRecordKey(id, kind)),
    isStored: async (id: string, kind: DeletionRecordKind) => {
      const records = await ports.open();
      return (
        (await (kind === 'symptom_entry'
          ? records.get('symptom_entry', id)
          : records.sourceRecords.get(id))) !== null
      );
    },
  };
}

/** A clear removes everything itself; a backup reads the files as a whole. */
const busy = () => isClearingLocalData() || activeLocalWork() === 'backup';

// Loaded on use: the database opens before these modules, and most starts have
// nothing to finish.
const finisher = createStoppedDeletionFinisher({
  open: () =>
    (
      require('../storage/secureDatabase') as typeof import('../storage/secureDatabase')
    ).openLocalStorage(),
  protection: createNativeProtectedDataWitness,
  finalizeLegacy: async (database, verify) => {
    const { agentMemoryDatabaseFacade } =
      require('../storage/agentMemoryDatabaseFacade') as typeof import('../storage/agentMemoryDatabaseFacade');
    const { isCurrentLocalAgentMemoryDatabase } =
      require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
    const owner = agentMemoryDatabaseFacade(database);
    const current = () => {
      verify();
      if (!isCurrentLocalAgentMemoryDatabase(owner))
        throw new Error('The database owner retired.');
    };
    const { openLocalDietRepository } =
      require('../diet/localDietRepository') as typeof import('../diet/localDietRepository');
    const { recoverDietFilesOnce } =
      require('../diet/dietFileRecovery') as typeof import('../diet/dietFileRecovery');
    const { finishLegacyConversationDeletion } =
      require('../storage/finishLegacyConversationDeletion') as typeof import('../storage/finishLegacyConversationDeletion');
    current();
    // One failure must not prevent the other deletion family, unless the owner retired.
    await recoverDietFilesOnce(openLocalDietRepository(), current, true).catch(
      () => undefined,
    );
    current();
    await finishLegacyConversationDeletion(owner, current);
  },
  remove: ({ id, sourceKind }, records, verify) => {
    if (sourceKind === 'symptom_entry')
      return (
        require('../routes/legacySymptomDeletion') as typeof import('../routes/legacySymptomDeletion')
      ).finishStoppedLegacySymptom(id, records, verify);
    return sourceKind === 'audio_recording'
      ? (
          require('../recording/recordingLibraryService') as typeof import('../recording/recordingLibraryService')
        ).recordingLibraryService.finishStoppedDeletion(id, records, verify)
      : (
          require('../medicalDocuments/medicalDocumentDeletion') as typeof import('../medicalDocuments/medicalDocumentDeletion')
        ).finishStoppedMedicalDocument(id, records, verify);
  },
});

export const finishStoppedDeletions = finisher.finish;
export const settleStoppedDeletions = async () => finisher.running();

/** Deletes at the person's request, after a running attempt, because both use
 * the same files. An item that the app has already removed gives `removed`
 * instead of a failure. Without an attempt the deletion starts at once, so
 * that it keeps its place in the queue of its library. */
export function afterStoppedDeletions<T>(
  id: string,
  removed: T,
  remove: () => Promise<T>,
  kind: DeletionRecordKind = 'source_record',
): Promise<T> {
  const start = () =>
    finisher.finished(id, kind)
      ? finisher
          .isStored(id, kind)
          .then(stored => (stored ? remove() : removed))
      : remove();
  return finisher.running()?.then(start) ?? start();
}
