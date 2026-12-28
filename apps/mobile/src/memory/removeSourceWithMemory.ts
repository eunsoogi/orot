import type { AgentMemoryService } from '@orot/agent-memory';
import type {
  OwnedSqlPhase,
  RecordRepository,
  SourceDeletionTimingPhase,
  SqlDatabase,
  SqlTimingObserver,
} from '@orot/storage';
import type { LocalE5RagService } from '../rag/localE5RagService';
import { whileDeletingSource } from '../storage/stoppedSourceDeletions';
import { protectedDatabaseOwnerIdentity } from '../storage/protectedReadEpoch';
import { removedDerivedResults } from '../healthkit/removedDerivedResults';
import { RecordIdSchema, type SourceRecord } from '@orot/domain';
import { createLocalE5RagService } from '../rag/localE5RagService';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../storage/secureDatabase';
import type { RecordingDeletionTimingProbe } from '../recording/recordingDeletionTiming';
import { notifyLocalSourceDeleted } from '../storage/localDataClearEvents';
import {
  beginRecordingDeletionTiming,
  endRecordingDeletionTiming,
  withRecordingDeletionTiming,
} from '../recording/recordingDeletionTiming';

export interface SourceMemoryDeletionResult {
  readonly sourceDeleted: boolean;
  readonly memoriesDeleted: number;
  readonly derivedWithdrawal?: Awaited<
    ReturnType<AgentMemoryService['removeSource']>
  >['derivedWithdrawal'];
  readonly sourceFailure?: { readonly cause: unknown };
}

// Preparation is tied to the open database, never to a recording or a process-wide boolean.
// A reopened database gets fresh schema checks; prepare() itself retries a failed initialization.
const deletionRagServices = new WeakMap<SqlDatabase, LocalE5RagService>();

function deletionRag(database: SqlDatabase): LocalE5RagService {
  let rag = deletionRagServices.get(database);
  if (!rag) {
    rag = createLocalE5RagService(database);
    deletionRagServices.set(database, rag);
  }
  return rag;
}

/** Deletes a source record and memories that cite the source or one of its cascading records. */
export async function removeLocalSourceWithMemory(
  sourceId: string,
  memory: AgentMemoryService,
  timingProbe?: RecordingDeletionTimingProbe,
  expectedRepository?: RecordRepository,
  verifySource?: (source: SourceRecord) => void,
): Promise<SourceMemoryDeletionResult> {
  beginRecordingDeletionTiming(timingProbe, 'derived-data-cleanup');
  const observeMemoryStage: NonNullable<
    Parameters<AgentMemoryService['removeSource']>[4]
  > = (stage, event) => {
    const span = {
      queue: 'memory-queue-wait',
      provenance: 'memory-provenance-scan',
      engine: 'memory-engine-acquire',
      forget: 'memory-forget',
      fences: 'memory-deletion-fences',
      commit: 'memory-batch-commit',
      'batch-admission': 'memory-batch-db-admission',
      'batch-state-read': 'memory-batch-state-read',
      'batch-record-writes': 'memory-batch-record-writes',
      'batch-fence-writes': 'memory-batch-fence-writes',
      'batch-settlement': 'memory-batch-db-settlement',
    } as const;
    const name = span[stage];
    if (event === 'begin') beginRecordingDeletionTiming(timingProbe, name);
    else endRecordingDeletionTiming(timingProbe, name, event);
  };
  const observeSnapshot: SqlTimingObserver<OwnedSqlPhase> = (phase, event) => {
    const span = {
      admission: 'source-reference-db-admission',
      body: 'source-reference-sql',
      settlement: 'source-reference-db-settlement',
    } as const;
    if (event === 'begin')
      beginRecordingDeletionTiming(timingProbe, span[phase]);
    else endRecordingDeletionTiming(timingProbe, span[phase], event);
  };
  const observeDelete: SqlTimingObserver<SourceDeletionTimingPhase> = (
    phase,
    event,
  ) => {
    const span = {
      admission: 'source-delete-db-admission',
      references: 'source-delete-reference-sql',
      fences: 'source-delete-fence-sql',
      vectors: 'source-delete-vector-sql',
      cascade: 'source-delete-cascade-sql',
      context: 'source-delete-context-sql',
      settlement: 'source-delete-db-settlement',
    } as const;
    if (event === 'begin')
      beginRecordingDeletionTiming(timingProbe, span[phase]);
    else endRecordingDeletionTiming(timingProbe, span[phase], event);
  };
  let derivedCleanupEnded = false;
  let committed = false;
  const endDerivedCleanup = (outcome: 'success' | 'failure') => {
    if (derivedCleanupEnded) return;
    derivedCleanupEnded = true;
    endRecordingDeletionTiming(timingProbe, 'derived-data-cleanup', outcome);
  };

  try {
    const normalizedSourceId = RecordIdSchema.parse(sourceId);
    const [database, repository] = await withRecordingDeletionTiming(
      timingProbe,
      'protected-database-open',
      () => Promise.all([openLocalAgentMemoryDatabase(), openLocalStorage()]),
    );
    // The staged deletion must never move to a replacement repository.
    if (expectedRepository && repository !== expectedRepository)
      throw new Error('The recording repository changed before deletion.');
    if (verifySource) {
      // Verify the exact row witness before phase-one memory removal touches anything.
      const current = await repository.sourceRecords.get(normalizedSourceId);
      if (!current) throw new Error('The source record is unavailable.');
      verifySource(current);
    }
    const rag = deletionRag(database);
    await withRecordingDeletionTiming(timingProbe, 'deletion-rag-prepare', () =>
      rag.prepare(),
    );
    // Capture cascade roots before SQL removal so transcript-only memory references are deleted too.
    const { typedReferences, deletionReferences } =
      await withRecordingDeletionTiming(
        timingProbe,
        'source-reference-snapshot',
        async () => {
          const typed = await repository.listTypedSourceDeletionReferences?.(
            normalizedSourceId,
            ...(timingProbe ? [observeSnapshot] : []),
          );
          const references = typed
            ? [...new Set(typed.map(reference => reference.id))].sort()
            : await repository.listSourceDeletionReferences(normalizedSourceId);
          return { typedReferences: typed, deletionReferences: references };
        },
      );
    // Keep the recording failure until removeSource returns its committed count.
    // A rejected Memory batch never produces a receipt.
    let physicalSourceIds: ReadonlySet<string> | undefined;
    let physical: ReturnType<typeof removedDerivedResults> | undefined;
    let sourceFailure: SourceMemoryDeletionResult['sourceFailure'];
    const removal = () =>
      memory.removeSource(
        normalizedSourceId,
        () => {
          // End derived cleanup before the source transaction so the two timings do not overlap.
          endDerivedCleanup('success');
          return withRecordingDeletionTiming(
            timingProbe,
            'database-delete-commit',
            async () =>
              (committed = await repository.sourceRecords.delete(
                normalizedSourceId,
                transaction =>
                  rag.deleteChunks([], [normalizedSourceId], transaction),
                timingProbe ? observeDelete : undefined,
                {
                  before: tx => {
                    physical = removedDerivedResults(tx, 'exact');
                    return physical.beforeWrite();
                  },
                  ...(verifySource && { verifySource }),
                  after: async (_tx, references) => {
                    physicalSourceIds = new Set([
                      normalizedSourceId,
                      ...references.map(row => row.id),
                    ]);
                    await physical?.collect();
                  },
                },
              )),
            // A concurrent deletion can leave the source absent without this write committing a delete.
            deleted => (deleted ? 'success' : 'unchanged'),
          ).catch((cause: unknown) => {
            if (!expectedRepository) throw cause;
            sourceFailure = { cause };
            return false;
          });
        },
        deletionReferences,
        typedReferences,
        timingProbe ? observeMemoryStage : undefined,
        withdrawal => {
          // Publish only derived withdrawals at phase one. The source still exists.
          if (!withdrawal.artifactIds?.size && !withdrawal.summaryIds?.size)
            return;
          notifyLocalSourceDeleted('local', undefined, {
            ...withdrawal,
            databaseOwner: protectedDatabaseOwnerIdentity(database),
            scopedDerivedDeletion: {},
          });
        },
      );
    const result = await whileDeletingSource(
      normalizedSourceId,
      removal,
      () => committed,
    )
      // Memory commits publish on their own channel. Only an actual source commit
      // can invalidate a mounted archive's source-derived presentation.
      .finally(() => {
        if (committed)
          notifyLocalSourceDeleted('local', undefined, {
            ...(physical && {
              scopedDerivedDeletion: {},
              databaseOwner: protectedDatabaseOwnerIdentity(database),
              artifactIds: physical.artifactIds(),
              summaryIds: physical.summaryIds(),
            }),
            sourceRecordIds:
              physicalSourceIds ??
              new Set([normalizedSourceId, ...deletionReferences]),
          });
      });
    endDerivedCleanup('success');
    if (sourceFailure) {
      const derived = result.derivedWithdrawal;
      if (
        !result.memoriesDeleted &&
        !derived?.artifactIds?.size &&
        !derived?.summaryIds?.size
      )
        throw sourceFailure.cause;
      return { ...result, sourceFailure };
    }
    return result;
  } catch (error) {
    endDerivedCleanup('failure');
    throw error;
  }
}
