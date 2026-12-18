import type { SqlDatabase, RecordRepository } from '@orot/storage';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';

import type { SavedVisitSourceData } from '../aiFeatures/integration/savedVisitQuestionSourcePorts';

/** Only a current exact body selection may open a viewer for its saved source. */
export function deferSavedVisitSourceData({
  database,
  records,
  current,
  open,
}: {
  readonly database: SqlDatabase;
  readonly records: RecordRepository;
  readonly current: () => boolean;
  readonly open: () => Promise<AiFeatureLocalData>;
}): SavedVisitSourceData {
  const owns = (signal: AbortSignal) => {
    if (
      signal.aborted ||
      !current() ||
      currentCanonicalEvidenceOwner() !== database
    )
      return false;
    const { isCurrentLocalRecordRepository } =
      require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
    return isCurrentLocalRecordRepository(records);
  };
  return {
    current: owns,
    async run(signal, withData) {
      const requireCurrent = (data?: AiFeatureLocalData) => {
        if (!owns(signal) || (data && data.isCurrentDatabase?.() !== true))
          throw new Error('Saved Visit source viewer unavailable');
      };
      requireCurrent();
      const data = await open();
      requireCurrent(data);
      const value = await withData(data);
      requireCurrent(data);
      return value;
    },
  };
}
