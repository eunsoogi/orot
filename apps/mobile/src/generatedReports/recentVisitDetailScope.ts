import type { SqlDatabase } from '@orot/storage';
import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { RecordRepository } from '@orot/storage';

export async function readRecentVisitDetailScope(
  database: SqlDatabase,
  signal: AbortSignal,
  dependencies: {
    data(): Promise<AiFeatureLocalData>;
    records(): Promise<RecordRepository>;
  },
) {
  const owns = () =>
    !signal.aborted && currentCanonicalEvidenceOwner() === database;
  if (!owns()) return;
  const { isCurrentLocalRecordRepository } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  if (!owns()) return;
  const records = await dependencies.records();
  const ownsRecords = () => owns() && isCurrentLocalRecordRepository(records);
  if (!ownsRecords()) return;
  const data = await dependencies.data();
  const current = () => ownsRecords() && data.isCurrentDatabase?.() === true;
  if (!current()) return;
  return { data, records, current };
}
