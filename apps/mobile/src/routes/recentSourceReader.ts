import { loadRecentSourceStorage } from './recentSourceStorage';
import type { RecentSourceRow } from '@orot/storage';
import { createOwnedRecentPageContinuation } from '../storage/ownedRecentPageContinuation';
import { bindIndexedRecentDocumentOwner } from './indexedRecentDocumentOwner';
import { readCommittedRecentSourcePage } from '../storage/committedRecentSourcePage';
import {
  noteStoppedDeletions,
  noteStoppedRows,
} from '../storage/stoppedSourceDeletions';
import { observeStoredRecordsRead } from '../storage/storedRecordsSeenDate';

export interface RecentMediaRow extends RecentSourceRow {
  readonly key: string;
}

type RecentMediaCursor = Pick<RecentMediaRow, 'key' | 'createdAt'>;
const unavailable = () => new Error('Recent sources are unavailable.');
const continuations =
  createOwnedRecentPageContinuation<RecentMediaRow>(unavailable);

export function isRecentAudioPageCurrent(row: RecentMediaRow): boolean {
  return row.kind === 'audio_recording' && continuations.isRowCurrent(row);
}

/** One protected indexed page; bodies and original locators stay in the detail repository. */
export async function loadRecentSourceMaterial(
  before?: RecentMediaCursor,
  options?: {
    signal: AbortSignal;
    canRetry: () => Promise<boolean>;
    isCurrent?: () => boolean;
    /** Also find the rows whose deletion did not finish. */
    noteStopped?: boolean;
  },
) {
  const requestCurrent = () =>
    !options?.signal.aborted && (options?.isCurrent?.() ?? true);
  if (!requestCurrent()) return [];
  const cursorOwner = continuations.requireOwnedCursor(before);
  const cursorCurrent = () => cursorOwner?.current() ?? true;
  const { isCurrentLocalAgentMemoryDatabase, openLocalAgentMemoryDatabase } =
    await loadRecentSourceStorage();
  if (!requestCurrent()) return [];
  if (!cursorCurrent()) throw unavailable();
  const owner = await openLocalAgentMemoryDatabase();
  const current = () =>
    (!cursorOwner || cursorOwner.database === owner) &&
    cursorCurrent() &&
    isCurrentLocalAgentMemoryDatabase(owner);
  const noteRead = observeStoredRecordsRead();
  const rows = await readCommittedRecentSourcePage(
    owner,
    before && { id: before.key, createdAt: before.createdAt },
    options?.signal,
    undefined,
    () => requestCurrent() && current(),
  );
  if (!requestCurrent()) return [];
  // A settled old database may still return valid metadata for its own rows.
  // Never offer that metadata after the actual connection owner is replaced.
  if (!current()) throw unavailable();
  noteRead(rows.length > 0);
  const page = rows.map(row => {
    const published = bindIndexedRecentDocumentOwner(row, current);
    continuations.bind(published, {
      database: owner,
      scope: owner,
      current: () => isCurrentLocalAgentMemoryDatabase(owner),
    });
    return published;
  });
  if (options?.noteStopped) {
    await noteStoppedRows(owner, page);
    if (!requestCurrent()) return [];
    if (!current()) throw unavailable();
  }
  return page;
}

loadRecentSourceMaterial.cursorForPageRow = continuations.cursorForPageRow;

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
  await noteStoppedDeletions(records, [source]);
  if (!current()) return null;
  captureOwner?.(current);
  return source;
}
