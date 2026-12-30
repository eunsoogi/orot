import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import {
  readSelectedHealthRecords,
  type SelectedHealthRecord,
} from '../healthEvidence/selectedHealthRecords';
import { currentRecordingProtection } from './conversationRecordingPickerPage';

/** Stored records, so a paired blood-pressure reading uses two. Ordinary
 * measurements up to this count fit one request; the exact size is still
 * checked before consent. The picker never trims a larger choice. */
export const maximumSelectedHealthRecords = 64;

export type PinnedHealthRecords = Readonly<{
  records: readonly SelectedHealthRecord[];
  /** True once a chosen row or one of its sources changed or was removed. */
  retired(): boolean;
  /** Whether the chosen rows are still what was ticked. */
  check(): Promise<boolean>;
}>;

/** Binds the exact chosen rows and their sources. The first check records the
 * sources and each later one reads everything again; a locked device refuses
 * the check without discarding the choice. */
export function pinHealthRecords(
  database: SqlDatabase,
  records: readonly SelectedHealthRecord[],
  current: () => boolean,
): PinnedHealthRecords {
  let sources: string | undefined;
  let retired = false;
  const readable = async () =>
    current() && (await currentRecordingProtection()) && current();
  const check = async () => {
    if (
      !records.length ||
      records.length > maximumSelectedHealthRecords ||
      retired ||
      !(await readable())
    )
      return false;
    const read = await readSelectedHealthRecords(database, records);
    if (!(await readable())) return false;
    const next = read && fingerprint(read.dependencies.map(fingerprint).sort());
    sources ??= next;
    if (!next || next !== sources) retired = true;
    return !retired;
  };
  return { records, check, retired: () => retired };
}
