import {
  measureHealthSyncOperation,
  type MeasureHealthSyncOperation,
} from '../syncTimingDiagnostic';
import { tryAdvanceSpecialEmptyObservationAnchor } from '../../storage/workoutStepAnchorContract';
import { commitHealthKitChanges } from '../commitHealthKitChanges';
import { insertAbsentDoseEvents, type SyncCheckpoint } from '@orot/storage';
import type { HealthKitNativeModule } from '../types';
import {
  DOSE_EVENT_CHECKPOINT_KEY,
  MEDICATION_DOSE_EVENT_PAGE_SIZE,
  type MedicationRepository,
  type MedicationSyncResult,
} from './syncTypes';
import { healthImportLease } from '../healthImportRetirement';
import { mapDoseEvent } from './doseEventMapper';
import { doseEventId, preserveIngestedAt } from './syncIdentity';
import {
  guardRecoveredDoseCommit,
  isCompositeDoseCursor,
  isRejectedMedicationDoseAnchor,
  type MedicationDoseRecoveryAttempt,
} from './doseAnchorRecovery';

const pageRequest = {
  feature: 'medications',
  sampleKind: 'medicationDoseEvents',
  limit: MEDICATION_DOSE_EVENT_PAGE_SIZE,
} as const;

/** Commits each bounded page before asking HealthKit for the next anchor. */
export async function syncDoseEventChanges(
  healthKit: Pick<HealthKitNativeModule, 'querySampleChanges'>,
  repository: MedicationRepository,
  checkpoint: SyncCheckpoint | null,
  now: () => string,
  replay = false,
  retainedConcepts: readonly string[] = [],
  measureCommit?: MeasureHealthSyncOperation,
  markUpsertsCommitted?: (pending: boolean) => void,
  doseRecovery?: MedicationDoseRecoveryAttempt,
): Promise<MedicationSyncResult['doseEvents']> {
  let cursor = checkpoint?.value ?? null;
  let upserted = 0;
  let deleted = 0;
  let cursorAdvanced = false;
  let pageCount = 0;
  const recovery =
    !replay && isCompositeDoseCursor(cursor) ? doseRecovery?.fence : undefined;
  let recovering = false;
  const requireUncleared = healthImportLease();

  const checkRecovery = async () => {
    if (!recovery) throw new Error('Medication recovery owner is missing.');
    await repository.transaction((_writer, sql) => recovery.check(sql, cursor));
  };

  while (true) {
    if (recovering) {
      await checkRecovery();
      recovery?.requireCurrent();
    }
    const request = {
      ...pageRequest,
      cursor,
      ...(replay && pageCount === 0 ? { resetAnchor: true } : {}),
      ...(recovering ? { freezeMedicationDoseScope: true as const } : {}),
      ...(pageCount === 0 && retainedConcepts.length > 0
        ? { medicationConceptIdentifiers: retainedConcepts }
        : {}),
    };
    const result = await healthKit
      .querySampleChanges(request)
      .catch(async error => {
        if (
          pageCount !== 0 ||
          !recovery ||
          !isRejectedMedicationDoseAnchor(error)
        )
          throw error;
        await checkRecovery();
        recovery.requireCurrent();
        recovering = true;
        doseRecovery?.rememberCheckpoint(cursor);
        // Send the same opaque composite and retained concepts. Native drops
        // only its inner anchor; the same medication scope policy still applies.
        return healthKit.querySampleChanges({
          ...request,
          resetAnchor: true,
          freezeMedicationDoseScope: true,
        });
      });
    if (result.status !== 'completed' || result.availability !== 'available') {
      return {
        status: pageCount === 0 ? 'notRun' : 'partial',
        upserted,
        deleted,
        cursorAdvanced,
      };
    }
    if (recovering && !isCompositeDoseCursor(result.cursor))
      throw new Error('Medication replay did not return a scoped cursor.');
    if (
      (result.hasMore || (recovering && pageCount === 0)) &&
      result.cursor === cursor
    ) {
      throw new Error(
        'HealthKit returned a full dose-event page without advancing its cursor.',
      );
    }

    const changes = await applyDoseEventPage(
      repository,
      result,
      cursor,
      now,
      replay || recovering,
      (!replay || checkpoint === null) && !recovering,
      measureCommit,
      markUpsertsCommitted,
      requireUncleared,
      recovering ? recovery : undefined,
    );
    upserted += changes.upserted;
    deleted += changes.deleted;
    cursorAdvanced ||= changes.cursorAdvanced;
    cursor = result.cursor ?? cursor;
    if (recovering) doseRecovery?.rememberCheckpoint(cursor);
    pageCount += 1;
    if (!result.hasMore) {
      return { status: 'completed', upserted, deleted, cursorAdvanced };
    }
  }
}

async function applyDoseEventPage(
  repository: MedicationRepository,
  result: Extract<
    Awaited<ReturnType<HealthKitNativeModule['querySampleChanges']>>,
    { status: 'completed' }
  >,
  previousCursor: string | null,
  now: () => string,
  replay: boolean,
  allowBatchInsert: boolean,
  measureCommit?: MeasureHealthSyncOperation,
  markUpsertsCommitted?: (pending: boolean) => void,
  requireUncleared?: () => void,
  recovery?: MedicationDoseRecoveryAttempt['fence'],
): Promise<{ upserted: number; deleted: number; cursorAdvanced: boolean }> {
  const ingestedAt = now();
  const candidates = result.addedSamples.map(sample =>
    mapDoseEvent(sample, ingestedAt),
  );
  const candidateIds = new Set(candidates.map(record => record.id));
  if (candidateIds.size !== candidates.length) {
    throw new Error(
      'HealthKit returned duplicate medication dose event identifiers.',
    );
  }
  const deletedIds = new Set(result.deletedSampleIds.map(doseEventId));
  if (
    deletedIds.size !== result.deletedSampleIds.length ||
    [...candidateIds].some(id => deletedIds.has(id))
  ) {
    throw new Error(
      'HealthKit returned conflicting medication dose event identifiers.',
    );
  }

  const nextCursor = result.cursor ?? previousCursor;
  const cursorAdvanced = nextCursor !== null && nextCursor !== previousCursor;
  let upserted = 0;
  let deleted = 0;
  recovery?.requireCurrent();
  const empty = candidates.length === 0 && deletedIds.size === 0;
  if (empty && !cursorAdvanced && !recovery) {
    return { upserted, deleted, cursorAdvanced: false };
  }

  if (!replay && empty && cursorAdvanced) {
    const advance = tryAdvanceSpecialEmptyObservationAnchor(
      repository,
      'medications',
      previousCursor,
      nextCursor,
      () => ingestedAt,
    );
    if (advance && (await measureHealthSyncOperation(measureCommit, advance)))
      return { upserted: 0, deleted: 0, cursorAdvanced: true };
  }
  const commitOwner = recovery
    ? guardRecoveredDoseCommit(repository, recovery)
    : repository;
  let covered = false;
  await measureHealthSyncOperation(measureCommit, () =>
    commitHealthKitChanges(
      commitOwner,
      async (writer, sql, beforeBatchInsert) => {
        if (recovery) await recovery.check(sql, previousCursor);
        // An explicit first import still resets the native anchor. Only a
        // true replay, deletion page or existing ID keeps the typed path.
        const inserted =
          allowBatchInsert &&
          deletedIds.size === 0 &&
          sql &&
          beforeBatchInsert &&
          (await insertAbsentDoseEvents(sql, candidates, beforeBatchInsert));
        if (inserted) upserted = candidates.length;
        else {
          for (const candidate of candidates) {
            const existing = await writer.get('dose_event', candidate.id);
            const next = preserveIngestedAt(existing, candidate);
            if (next !== existing) {
              await writer.put('dose_event', next);
              upserted += 1;
            }
          }
        }
        for (const id of deletedIds) {
          if (await writer.delete('dose_event', id)) deleted += 1;
        }
        recovery?.requireCurrent();
        if (cursorAdvanced && nextCursor) {
          await writer.putSyncCheckpoint({
            key: DOSE_EVENT_CHECKPOINT_KEY,
            value: nextCursor,
            updatedAt: now(),
          });
        }
        recovery?.requireCurrent();
        return deleted;
      },
      () => {
        covered = true;
      },
      requireUncleared,
    ),
  );
  if (covered) markUpsertsCommitted?.(false);
  else if (upserted > 0) markUpsertsCommitted?.(true);
  return { upserted, deleted, cursorAdvanced };
}
