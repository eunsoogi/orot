import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import type { HoldRecordingRevision } from '../aiFeatures/integration/recordingRevisionHold';
import {
  readSelectedHealthRecords,
  type SelectedHealthRecord,
} from '../healthEvidence/selectedHealthRecords';
import { captureIndependentReadRevision } from '../storage/protectedReadRevision';
import { currentRecordingProtection } from './conversationRecordingPickerPage';

/** Stored records, so a paired blood-pressure reading uses two. Ordinary
 * measurements up to this count fit one request; the exact size is still
 * checked before consent. The picker never trims a larger choice. */
export const maximumSelectedHealthRecords = 64;

// An import may commit unrelated rows while the chosen ones are being read.
const attempts = 3;

export type PinnedHealthRecords = Readonly<{
  records: readonly SelectedHealthRecord[];
  /** True once a chosen row or one of its sources changed or was removed. */
  retired(): boolean;
  hold: HoldRecordingRevision;
}>;

/** Binds the exact chosen rows and their sources. The first hold records the
 * sources and each later one reads everything again; a locked device refuses
 * the hold without discarding the choice. */
export function pinHealthRecords(
  database: SqlDatabase,
  records: readonly SelectedHealthRecord[],
  current: () => boolean,
): PinnedHealthRecords {
  let sources: string | undefined;
  let retired = false;
  const hold: HoldRecordingRevision = async () => {
    if (!records.length || records.length > maximumSelectedHealthRecords)
      return;
    for (let attempt = 0; attempt < attempts && !retired; attempt++) {
      if (!current() || !(await currentRecordingProtection()) || !current())
        return;
      const revision = captureIndependentReadRevision(database);
      if (!revision) return;
      const read = await readSelectedHealthRecords(database, records);
      if (!(await currentRecordingProtection()) || !current()) return;
      const next =
        read && fingerprint(read.dependencies.map(fingerprint).sort());
      sources ??= next;
      if (!next || next !== sources) retired = true;
      else if (revision.current())
        return {
          current: () => !retired && current() && revision.current(),
          dispose() {},
        };
    }
  };
  return { records, hold, retired: () => retired };
}
