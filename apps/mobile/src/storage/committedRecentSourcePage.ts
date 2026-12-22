import { reportRecentSourceFailure } from '../providers/recentSourceFailureDiagnostic';
import {
  listRecentSourcePage,
  type RecentSourceCursor,
  type RecentSourceRow,
  type SqlDatabase,
} from '@orot/storage';
import { readCommittedScreen } from './committedScreenRead';

/** One indexed read takes a single turn on the shared connection. Exclusive
 * transaction admission already keeps any other statement out of it, so its
 * rows are one committed snapshot: no app-side epoch, revision stamp or paint
 * receipt decides whether they may be shown, and an unrelated concurrent
 * writer (for example a Conversation tool event) cannot turn them into a
 * failure. Genuine SQL or transaction errors still reject. */
async function readPage(
  database: SqlDatabase,
  before: RecentSourceCursor | undefined,
  signal: AbortSignal | undefined,
  ownerCurrent: () => boolean,
): Promise<readonly RecentSourceRow[]> {
  const snapshot: {
    rows?: readonly RecentSourceRow[];
    queryFailed?: boolean;
  } = {};
  await database
    .transaction(async tx => {
      // The connection queue can settle after a real database replacement.
      if (signal?.aborted || !ownerCurrent()) return;
      try {
        snapshot.rows = await listRecentSourcePage(tx, before);
      } catch (error) {
        reportRecentSourceFailure('recent_records_media_query', error, signal);
        // Settle normally; don't roll back an unrelated native dispatch.
        snapshot.queryFailed = true;
      }
    })
    .catch(error => {
      reportRecentSourceFailure(
        'recent_records_media_settlement',
        error,
        signal,
      );
      throw error;
    });
  if (snapshot.queryFailed)
    throw new Error('Committed recent sources are unavailable.');
  if (signal?.aborted || !snapshot.rows) return [];
  return snapshot.rows;
}

/** Read one committed page of recent sources for the owning tab or route.
 * Cancellation returns no rows; SQLite errors reject without retry. The
 * `canRetry` argument remains for callers that used to gate writer-settlement
 * retries; a read no longer waits for writers. */
export async function readCommittedRecentSourcePage(
  database: SqlDatabase,
  before?: RecentSourceCursor,
  signal?: AbortSignal,
  _canRetry?: () => Promise<boolean>,
  ownerCurrent: () => boolean = () => true,
): Promise<readonly RecentSourceRow[]> {
  if (signal?.aborted || !ownerCurrent()) return [];
  return readCommittedScreen(
    database,
    reader => readPage(reader, before, signal, ownerCurrent),
    'one',
  );
}
