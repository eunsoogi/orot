import type { SqlDatabase } from '@orot/storage';
import {
  isRecentAudioPageCurrent,
  type RecentMediaRow,
} from '../routes/recentSourceReader';
import { loadRecentSourceStorage } from '../routes/recentSourceStorage';
import { protectedDatabaseOwnerIdentity } from '../storage/protectedReadEpoch';
import { currentRecordingProtection } from './conversationRecordingPickerPage';
import { selectedReferenceRecheck } from './selectedReferenceRecheck';

// Transcript revisions are append-only. Deleting the source cascades to all
// segments and tombstones its ID. Never load segment text or an audio locator.
// No result means that nothing is known, because the read failed. A result
// without a revision means that the source is gone.
async function sample(database: SqlDatabase, row: RecentMediaRow) {
  const result: { revision?: string } = {};
  try {
    await database.transaction(async tx => {
      delete result.revision;
      const { rows } = await tx.execute(
        `SELECT json_extract(s.payload_json,'$.contentHash') AS digest,
           (SELECT count(*) FROM transcript_segments
            WHERE json_extract(payload_json,'$.recordingSourceId')=?) AS revisions
         FROM source_records s WHERE s.id=? AND s.recorded_at=?
           AND json_extract(s.payload_json,'$.recordedAt')=s.recorded_at
           AND json_extract(s.payload_json,'$.sourceKind')='audio_recording'
           AND json_extract(s.payload_json,'$.id')=s.id
           AND NOT EXISTS (SELECT 1 FROM source_deletion_tombstones WHERE source_id=s.id)`,
        [row.id, row.id, row.createdAt],
      );
      const item = rows[0];
      if (
        typeof item?.digest === 'string' &&
        item.digest &&
        typeof item.revisions === 'number' &&
        Number.isSafeInteger(item.revisions) &&
        item.revisions > 0
      )
        result.revision = JSON.stringify([item.digest, item.revisions]);
    });
    return result;
  } catch {
    // A failed read neither renews nor ends the selection.
  }
}

/** The choice ends when its source changed or is gone, or when its owner retires
 * it. A lock or a failed read refuses only this check, so that the kept recording
 * can go after the unlock. */
export async function pinRecordingTranscript(row: RecentMediaRow) {
  if (row.key !== row.id || !isRecentAudioPageCurrent(row)) return;
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await loadRecentSourceStorage();
  const database = await openLocalAgentMemoryDatabase();
  const owner = protectedDatabaseOwnerIdentity(database);
  const id = row.id;
  const current = () =>
    row.key === id &&
    row.id === id &&
    isRecentAudioPageCurrent(row) &&
    isCurrentLocalAgentMemoryDatabase(database);
  if (
    !owner ||
    !current() ||
    !(await currentRecordingProtection()) ||
    !current()
  )
    return;
  const first = await sample(database, row);
  if (!first) return;
  const { revision } = first;
  if (!(await currentRecordingProtection()) || !current() || !revision) return;
  let token: symbol | null = Symbol();
  const selected = { owner, id, kind: 'audio_recording' as const, revision };
  const matches = selectedReferenceRecheck(selected, () =>
    current() ? token : null,
  );
  const retire = () => {
    token = null;
  };
  /** Reads the source once more, right before a Send starts. */
  const check = async () => {
    if (
      !matches(selected) ||
      !(await currentRecordingProtection()) ||
      !matches(selected)
    )
      return false;
    const reading = await sample(database, row);
    if (!reading) return false;
    // Only an unlocked read proves that the source changed.
    if (!(await currentRecordingProtection())) return false;
    if (reading.revision !== revision) retire();
    return matches(selected);
  };
  return { check, retire, current: () => matches(selected) };
}
