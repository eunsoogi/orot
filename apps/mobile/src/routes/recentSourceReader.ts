import { loadRecentSourceStorage } from './recentSourceStorage';
import type { RecentSourceRow } from '@orot/storage';
import { bindIndexedRecentDocumentOwner } from './indexedRecentDocumentOwner';
import { readCommittedRecentSourcePage } from '../storage/committedRecentSourcePage';

export interface RecentMediaRow extends RecentSourceRow {
  readonly key: string;
}

const audioPageOwners = new WeakMap<RecentMediaRow, () => boolean>();

export function isRecentAudioPageCurrent(row: RecentMediaRow): boolean {
  return (
    row.kind === 'audio_recording' && audioPageOwners.get(row)?.() === true
  );
}

/** One protected indexed page; bodies and original locators stay in the detail repository. */
export async function loadRecentSourceMaterial(
  before?: Pick<RecentMediaRow, 'key' | 'createdAt'>,
  options?: {
    signal: AbortSignal;
    canRetry: () => Promise<boolean>;
  },
) {
  const { isCurrentLocalAgentMemoryDatabase, openLocalAgentMemoryDatabase } =
    await loadRecentSourceStorage();
  const owner = await openLocalAgentMemoryDatabase();
  const current = () => isCurrentLocalAgentMemoryDatabase(owner);
  return (
    await readCommittedRecentSourcePage(
      owner,
      before && { id: before.key, createdAt: before.createdAt },
      options?.signal,
    )
  ).map(row => {
    const published = bindIndexedRecentDocumentOwner(row, current);
    if (row.kind === 'audio_recording') audioPageOwners.set(published, current);
    return published;
  });
}

/** Called only for the selected audio row; never restore all audio/transcripts to build a feed. */
export async function readSelectedRecentRecording(
  id: string,
  captureOwner?: (current: () => boolean) => void,
  rowCurrent: () => boolean = () => true,
) {
  const { isCurrentLocalRecordRepository, openLocalStorage } =
    await loadRecentSourceStorage();
  const records = await openLocalStorage();
  const current = () => rowCurrent() && isCurrentLocalRecordRepository(records);
  if (!current()) return null;
  const source = await records.transaction(reader =>
    current() ? reader.get('source_record', id) : Promise.resolve(null),
  );
  if (
    !current() ||
    source?.sourceKind !== 'audio_recording' ||
    source.id !== id
  )
    return null;
  captureOwner?.(current);
  return source;
}
