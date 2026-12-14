import type { SqlDatabase } from '@orot/storage';
import { createHealthKitImportCommitSignal } from '../healthKitImportCommitSignal';

/** A mounted medication reader can re-read its own protected month after an upsert. */
const medication = createHealthKitImportCommitSignal<[owner: SqlDatabase]>();
export const subscribeMedicationImportCommitted = medication.subscribe;
export const notifyMedicationImportCommitted = medication.notify;
