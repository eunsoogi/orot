import { applyDefinitionSnapshot } from './definitions';
import { trackMedicationDoseRecovery } from './doseAnchorRecovery';
import { syncDoseEventChanges } from './doseEventSync';
import type { MedicationSyncOptions, MedicationSyncResult } from './syncTypes';
import {
  DOSE_EVENT_CHECKPOINT_KEY,
  MEDICATION_DEFINITION_LIMIT,
} from './syncTypes';
import { rememberHealthKitAutoSyncRequest } from '../autoSyncCheckpoint';
import { healthImportLease } from '../healthImportRetirement';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';

export type { MedicationSyncOptions, MedicationSyncResult } from './syncTypes';

/** Imports definitions and dose logs while preserving source uncertainty and replay safety. */
export async function syncHealthKitMedications(
  options: MedicationSyncOptions,
): Promise<MedicationSyncResult> {
  const notify = options.onAutomaticUpsertsCommitted;
  if (!notify) return importMedications(options, () => {});
  let committed = false;
  let cleared = false;
  const unsubscribe = subscribeLocalDataClear(() => {
    cleared = true;
  });
  try {
    return await importMedications(options, pending => {
      committed = pending;
    });
  } finally {
    unsubscribe();
    // An earlier dose page may have committed even if a later page failed.
    if (committed && !cleared) notify();
  }
}

async function importMedications(
  options: MedicationSyncOptions,
  markCommitted: (pending: boolean) => void,
): Promise<MedicationSyncResult> {
  if (options.rememberForAutoSync) {
    await rememberHealthKitAutoSyncRequest(
      options.repository,
      'medications',
      options.now,
    );
  }
  const requireUncleared = healthImportLease();
  const checkpoint = await options.repository.getSyncCheckpoint(
    DOSE_EVENT_CHECKPOINT_KEY,
  );
  // Seed old checkpoints before reconciliation removes a no-longer-visible
  // definition. This reads catalog metadata, never the entire dose history.
  const retainedConcepts = await options.repository.transaction(async writer =>
    (await writer.list('medication_definition'))
      .filter(
        record =>
          record.provenance.origin === 'imported' &&
          record.provenance.source?.system === 'healthkit',
      )
      .map(record => record.medicationConceptIdentifier),
  );
  const definitionResult = await options.healthKit.queryMedicationDefinitions(
    MEDICATION_DEFINITION_LIMIT,
  );
  const recovery = trackMedicationDoseRecovery(options.doseRecoveryOwner);
  const doseEvents = await syncDoseEventChanges(
    options.healthKit,
    options.repository,
    // Keep the query's historical medication scope, including removed concepts.
    // Native replay resets only the anchor; committed pages replace it atomically.
    checkpoint,
    options.now,
    options.refreshDoseHistory,
    retainedConcepts,
    options.measureCommit,
    markCommitted,
    recovery,
  );
  // A legacy checkpoint's only durable concept source may be these definitions.
  // Do not remove them before dose scope is committed; failed/partial reads
  // preserve them so a retry can still ask HealthKit for the missing tombstones.
  const definitions = await applyDefinitionSnapshot(
    recovery?.definitionsRepository(options.repository) ?? options.repository,
    definitionResult,
    options.now,
    doseEvents.status === 'completed',
    options.measureCommit,
    markCommitted,
    requireUncleared,
  );
  return { definitions, doseEvents };
}
