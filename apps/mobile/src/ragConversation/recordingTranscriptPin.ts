import type { SqlDatabase } from '@orot/storage';
import type { HoldRecordingTime } from '../aiFeatures/integration/selectedRecordingTimestampProof';
import {
  isRecentAudioPageCurrent,
  type RecentMediaRow,
} from '../routes/recentSourceReader';
import { loadRecentSourceStorage } from '../routes/recentSourceStorage';
import {
  acquireIndependentReadEpoch,
  protectedDatabaseOwnerIdentity,
} from '../storage/protectedReadEpoch';
import { currentRecordingProtection } from './conversationRecordingPickerPage';
import { selectedReferenceRecheck } from './selectedReferenceRecheck';

// Transcript revisions are append-only. Deleting the source cascades to all
// segments and tombstones its ID. Never load segment text or an audio locator.
async function sample(database: SqlDatabase, row: RecentMediaRow) {
  const result: {
    epoch?: ReturnType<typeof acquireIndependentReadEpoch>;
    revision?: string;
  } = {};
  try {
    await database.transaction(async tx => {
      result.epoch = acquireIndependentReadEpoch(database);
      if (!result.epoch) return;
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
    if (result.revision && result.epoch?.current())
      return { revision: result.revision, epoch: result.epoch };
  } catch {
    // A failed read cannot renew the selection.
  }
  result.epoch?.dispose();
}

/** The picker owns retirement on deletion, lock, replacement and unmount.
 * Use a fresh short read for each handoff so unrelated indexing can commit. */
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
  try {
    if (
      !(await currentRecordingProtection()) ||
      !current() ||
      !first.epoch.current()
    )
      return;
  } finally {
    first.epoch.dispose();
  }
  let token: symbol | null = Symbol();
  const selected = { owner, id, kind: 'audio_recording' as const, revision };
  const check = selectedReferenceRecheck(selected, () =>
    current() ? token : null,
  );
  const retire = () => {
    token = null;
  };
  const hold: HoldRecordingTime = async () => {
    let reading: Awaited<ReturnType<typeof sample>>;
    let acquired = false;
    try {
      if (
        !check(selected) ||
        !(await currentRecordingProtection()) ||
        !check(selected)
      )
        return;
      reading = await sample(database, row);
      if (
        !reading?.epoch.current() ||
        !check({ ...selected, revision: reading.revision })
      )
        return;
      const { epoch } = reading;
      acquired = true;
      return {
        current: () => check(selected) && epoch.current(),
        dispose: () => epoch.dispose(),
      };
    } finally {
      if (!acquired) {
        reading?.epoch.dispose();
        retire();
      }
    }
  };
  return { hold, retire, current: () => check(selected) };
}
