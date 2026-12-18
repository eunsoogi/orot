import type { SqlExecutor } from '@orot/storage';
import { ownedTransactionCommit } from '../../storage/guardedRecordTransaction';
import { healthKitAutoSyncRequestKey } from '../automaticHealthMetadataKeys';
import { autoSyncSelectionRevision } from '../autoSyncSelectionRevision';
import {
  DOSE_EVENT_CHECKPOINT_KEY,
  type MedicationRepository,
} from './syncTypes';

const compositePrefix = 'medication-dose:';
const invalidInnerAnchor = 'INVALID_MEDICATION_DOSE_ANCHOR';
const requestKey = healthKitAutoSyncRequestKey('medications');

export type MedicationDoseRecoveryOwner = {
  readonly requestedAt: string;
  readonly current: () => boolean;
};

/** Capture before loading definitions. An off/on change must not revive an
 * already running operation, even if the stored choice ends up unchanged. */
export function captureMedicationDoseRecoveryOwner(
  repository: object,
  requestedAt: string,
  currentRepository: (() => boolean) | undefined,
): MedicationDoseRecoveryOwner | undefined {
  const revision = autoSyncSelectionRevision(repository);
  if (!currentRepository || revision?.pending.size) return;
  const stamp = revision?.stamp;
  return {
    requestedAt,
    current: () => {
      const current = autoSyncSelectionRevision(repository);
      return (
        currentRepository() &&
        current?.stamp === stamp &&
        !current?.pending.size
      );
    },
  };
}

export function isCompositeDoseCursor(value: string | null): value is string {
  return typeof value === 'string' && value.startsWith(compositePrefix);
}

/** Native emits this code only after the retained medication scope
 * has been decoded and checked, never for JS or native response validation. */
export function isRejectedMedicationDoseAnchor(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === invalidInnerAnchor
  );
}

/** A replay may not replace a newer cursor or use a later opt-in. Check the
 * same transaction before dose mutations and check its live owner at commit. */
export function medicationDoseRecoveryFence(
  owner: MedicationDoseRecoveryOwner,
) {
  const requireCurrent = () => {
    if (!owner.current()) throw new Error('Medication sync owner expired.');
  };
  return {
    requireCurrent,
    async check(sql: SqlExecutor | undefined, previousCursor: string | null) {
      requireCurrent();
      if (!sql || !isCompositeDoseCursor(previousCursor))
        throw new Error('Medication recovery needs a current scoped cursor.');
      const { rows } = await sql.execute(
        'SELECT checkpoint_key, value, updated_at FROM healthkit_sync_checkpoints WHERE checkpoint_key IN (?, ?)',
        [DOSE_EVENT_CHECKPOINT_KEY, requestKey],
      );
      requireCurrent();
      const checkpoint = rows.find(
        row => row.checkpoint_key === DOSE_EVENT_CHECKPOINT_KEY,
      );
      const selected = rows.find(row => row.checkpoint_key === requestKey);
      if (
        checkpoint?.value !== previousCursor ||
        selected?.value !== 'requested' ||
        selected.updated_at !== owner.requestedAt
      )
        throw new Error('Medication recovery scope changed.');
    },
  };
}

/** The definitions read precedes the dose query. Once recovery is attempted,
 * bind that follow-up write to the same owner and the last durable dose cursor.
 * Ordinary incremental and explicit imports retain their existing behavior. */
export function trackMedicationDoseRecovery(
  owner: MedicationDoseRecoveryOwner | undefined,
) {
  if (!owner) return;
  const fence = medicationDoseRecoveryFence(owner);
  let cursor: string | undefined;
  return {
    fence,
    rememberCheckpoint(checkpoint: string | null) {
      if (!isCompositeDoseCursor(checkpoint))
        throw new Error('Medication recovery needs a current scoped cursor.');
      cursor = checkpoint;
    },
    definitionsRepository(repository: MedicationRepository) {
      if (cursor === undefined) return repository;
      fence.requireCurrent();
      return guardRecoveredDoseCommit(repository, fence, cursor);
    },
  };
}

export type MedicationDoseRecoveryAttempt = NonNullable<
  ReturnType<typeof trackMedicationDoseRecovery>
>;

/** Recheck ownership after all post-write capture work, just before the
 * repository transaction can commit recovered rows and their cursor. */
export function guardRecoveredDoseCommit(
  repository: MedicationRepository,
  recovery: ReturnType<typeof medicationDoseRecoveryFence>,
  checkpoint?: string,
): Pick<MedicationRepository, 'transaction'> {
  return {
    transaction: operation =>
      repository.transaction(async (writer, sql) => {
        const commit =
          checkpoint === undefined ? undefined : ownedTransactionCommit(sql);
        if (checkpoint !== undefined) {
          if (!commit)
            throw new Error(
              'Medication definitions need an owned transaction.',
            );
          await recovery.check(sql, checkpoint);
        }
        const value = await operation(
          {
            ...writer,
            put(kind, record) {
              recovery.requireCurrent();
              return writer.put(kind, record);
            },
            delete(kind, id) {
              recovery.requireCurrent();
              return writer.delete(kind, id);
            },
          },
          sql,
        );
        // Only terminal definitions explicitly seal. A recovered dose page
        // retains its original settlement and no ambiguous write is retried.
        if (commit) commit(recovery.requireCurrent);
        else recovery.requireCurrent();
        return value;
      }),
  };
}
