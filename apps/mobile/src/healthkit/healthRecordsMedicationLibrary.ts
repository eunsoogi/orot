import type { DoseEvent } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import type {
  RecordRepository,
  SqlDatabase,
  HealthMedicationPage,
  HealthMedicationPageRequest,
} from '@orot/storage';

export type ImportedMedicationDose = Extract<
  DoseEvent,
  { eventKind: 'observed' }
>;

export type HealthRecordsMedicationData = HealthMedicationPage;
export type HealthRecordsMedicationLoader = (
  request?: HealthMedicationPageRequest,
) => Promise<HealthRecordsMedicationData>;

export const emptyHealthRecordsMedicationData: HealthRecordsMedicationData = {
  definitions: [],
  doseEvents: [],
};

export function loadEmptyHealthRecordsMedicationData(
  request?: HealthMedicationPageRequest,
): Promise<HealthRecordsMedicationData> {
  return Promise.resolve(
    request?.monthlyTakenOnly && request.fromInclusive
      ? {
          ...emptyHealthRecordsMedicationData,
          monthlyTaken: {
            status: 'complete',
            fromInclusive: request.fromInclusive,
            toInclusive: request.toInclusive,
            observedCount: 0,
            takenCount: 0,
            unverifiedCount: 0,
            medications: [],
          },
        }
      : emptyHealthRecordsMedicationData,
  );
}

/** Avoids opening production storage when an app test injects observation fixtures. */
export function resolveHealthRecordsMedicationLoader(
  injectedLoader: HealthRecordsMedicationLoader | undefined,
  useEmptyLoader: boolean,
): HealthRecordsMedicationLoader {
  return (
    injectedLoader ??
    (useEmptyLoader
      ? loadEmptyHealthRecordsMedicationData
      : listLocalHealthRecordMedicationData)
  );
}

/** Reads imported HealthKit rows already stored locally without starting an import. */
export async function listLocalHealthRecordMedicationData(
  request?: HealthMedicationPageRequest,
): Promise<HealthRecordsMedicationData> {
  if (request?.monthlyTakenOnly) {
    const storage = await import('../storage/secureDatabase');
    return readProtectedMedicationMonth(
      request,
      storage.openLocalAgentMemoryDatabase,
      storage.isCurrentLocalAgentMemoryDatabase,
    );
  }
  const { openLocalStorage } = await import('../storage/secureDatabase');
  return listHealthRecordMedicationData(await openLocalStorage(), request);
}

const monthOwners = new WeakMap<
  HealthRecordsMedicationData,
  {
    owner: SqlDatabase;
    current: () => boolean;
  }
>();

/** Only a result issued by the protected month reader may receive import wakes. */
export function medicationMonthOwner(page: HealthRecordsMedicationData) {
  return monthOwners.get(page);
}

/** Only the monthly view checks its owner; medication Details is unchanged.
 * Unrelated writes, such as Conversation tool events, neither refuse nor
 * discard the read. Only a replaced database retires it; deletions arrive as
 * source events, and a real open/read failure stays a failure. */
export async function readProtectedMedicationMonth(
  request: HealthMedicationPageRequest,
  openOwner: () => Promise<SqlDatabase>,
  ownerCurrent: (owner: SqlDatabase) => boolean = () => true,
): Promise<HealthRecordsMedicationData> {
  const owner = await openOwner();
  const result = await listHealthRecordMedicationData(
    createRecordRepository(owner),
    request,
  );
  if (!ownerCurrent(owner))
    throw new Error('Protected medication records were replaced.');
  monthOwners.set(result, { owner, current: () => ownerCurrent(owner) });
  return result;
}

export async function listHealthRecordMedicationData(
  repository: Pick<RecordRepository, 'listHealthMedicationPage'>,
  request: HealthMedicationPageRequest = {
    toInclusive: new Date().toISOString(),
    includeTotals: true,
  },
): Promise<HealthRecordsMedicationData> {
  // The storage query filters imported HealthKit rows before decoding a bounded page.
  return repository.listHealthMedicationPage(request);
}
