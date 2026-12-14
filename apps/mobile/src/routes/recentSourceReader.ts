import { loadRecentSourceStorage } from './recentSourceStorage';
import type { RecentSourceRow, SqlDatabase } from '@orot/storage';
import { bindIndexedRecentDocumentOwner } from './indexedRecentDocumentOwner';
import { readCommittedRecentSourcePage } from '../storage/committedRecentSourcePage';

export interface RecentMediaRow extends RecentSourceRow {
  readonly key: string;
}

type RecentMediaCursor = Pick<RecentMediaRow, 'key' | 'createdAt'>;
type MediaPageOwner = {
  readonly database: SqlDatabase;
  readonly current: () => boolean;
  readonly cursor: RecentMediaCursor;
};

// Only published rows and their exact in-process cursors carry this witness.
const pageOwners = new WeakMap<RecentMediaRow, MediaPageOwner>();
const cursorOwners = new WeakMap<RecentMediaCursor, MediaPageOwner>();

export function isRecentAudioPageCurrent(row: RecentMediaRow): boolean {
  return (
    row.kind === 'audio_recording' && pageOwners.get(row)?.current() === true
  );
}

function cursorForPageRow(row: RecentMediaRow) {
  const owner = pageOwners.get(row);
  if (!owner?.current()) return null;
  cursorOwners.set(owner.cursor, owner);
  return owner.cursor;
}

/** One protected indexed page; bodies and original locators stay in the detail repository. */
export async function loadRecentSourceMaterial(
  before?: RecentMediaCursor,
  options?: {
    signal: AbortSignal;
    canRetry: () => Promise<boolean>;
    isCurrent?: () => boolean;
  },
) {
  const requestCurrent = () =>
    !options?.signal.aborted && (options?.isCurrent?.() ?? true);
  if (!requestCurrent()) return [];
  const unavailable = () => new Error('Recent sources are unavailable.');
  const cursorOwner = before && cursorOwners.get(before);
  const cursorCurrent = () => !before || cursorOwner?.current() === true;
  if (!cursorCurrent()) throw unavailable();
  const { isCurrentLocalAgentMemoryDatabase, openLocalAgentMemoryDatabase } =
    await loadRecentSourceStorage();
  if (!requestCurrent()) return [];
  if (!cursorCurrent()) throw unavailable();
  const owner = await openLocalAgentMemoryDatabase();
  const current = () =>
    (!cursorOwner || cursorOwner.database === owner) &&
    cursorCurrent() &&
    isCurrentLocalAgentMemoryDatabase(owner);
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
  return rows.map(row => {
    const published = bindIndexedRecentDocumentOwner(row, current);
    pageOwners.set(published, {
      database: owner,
      current: () => isCurrentLocalAgentMemoryDatabase(owner),
      cursor: Object.freeze({
        key: published.key,
        createdAt: published.createdAt,
      }),
    });
    return published;
  });
}

loadRecentSourceMaterial.cursorForPageRow = cursorForPageRow;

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
