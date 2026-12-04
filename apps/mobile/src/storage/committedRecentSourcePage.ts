import { reportRecentSourceFailure } from '../providers/recentSourceFailureDiagnostic';
import { settleRecentPublication } from './settledRecentPublication';
import {
  createBoundReadResultWitness,
  type BoundReadResultWitness,
} from './boundReadResultWitness';
import {
  listRecentSourcePage,
  type RecentSourceCursor,
  type RecentSourceRow,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';

type SettledMedia = Readonly<{
  owner: () => boolean;
  onSettled(
    value: NonNullable<ReturnType<typeof settleRecentPublication>>,
  ): void;
}>;

/** One indexed read takes a single turn on the shared connection. Exclusive
 * transaction admission already keeps any other statement out of it, so its
 * rows are one committed snapshot: no app-side epoch decides whether they may
 * be shown, and an unrelated concurrent writer (for example a Conversation
 * tool event) cannot turn them into a failure. Genuine SQL or transaction
 * errors still reject. The optional settled-paint sensor only decides whether
 * a retained-paint receipt is issued; losing it never hides the rows. */
async function readPage(
  database: SqlDatabase,
  before: RecentSourceCursor | undefined,
  signal?: AbortSignal,
  settled?: SettledMedia,
): Promise<readonly RecentSourceRow[]> {
  const snapshot: {
    rows?: readonly RecentSourceRow[];
    queryFailed?: boolean;
    witness?: BoundReadResultWitness;
  } = {};
  const sampleOptional = async (tx: SqlExecutor) => {
    try {
      await snapshot.witness?.sample(tx);
    } catch {
      // Optional paint authorization is not the ordinary media query verdict.
      snapshot.witness?.dispose();
      snapshot.witness = undefined;
    }
  };
  try {
    await database
      .transaction(async tx => {
        if (signal?.aborted) return;
        if (settled) {
          snapshot.witness = createBoundReadResultWitness(
            database,
            () => !signal?.aborted && settled.owner(),
            { requireSettledOwner: true },
          );
          await sampleOptional(tx);
        }
        try {
          snapshot.rows = await listRecentSourcePage(tx, before);
        } catch (error) {
          reportRecentSourceFailure(
            'recent_records_media_query',
            error,
            signal,
          );
          // Settle normally; don't roll back an unrelated native dispatch.
          snapshot.queryFailed = true;
          return;
        }
        if (snapshot.witness) await sampleOptional(tx);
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
    if (settled && snapshot.witness) {
      const receipt = settleRecentPublication(
        database,
        snapshot.witness,
        'media',
        snapshot.rows.map(row => ({ key: row.id, createdAt: row.createdAt })),
        snapshot.rows.length === 20,
        settled.owner,
      );
      if (receipt) {
        try {
          settled.onSettled(receipt);
        } catch (error) {
          receipt.dispose();
          throw error;
        }
      }
    }
    return snapshot.rows;
  } finally {
    snapshot.witness?.dispose();
  }
}

/** Read one committed page of recent sources for the owning tab or route.
 * Cancellation returns no rows; SQLite errors reject without retry. The
 * `canRetry` and `ownsInitialRead` arguments remain for callers that used to
 * gate writer-settlement retries; a read no longer waits for writers. */
export async function readCommittedRecentSourcePage(
  database: SqlDatabase,
  before?: RecentSourceCursor,
  signal?: AbortSignal,
  _canRetry?: () => Promise<boolean>,
  settled?: SettledMedia,
  _ownsInitialRead = settled?.owner,
): Promise<readonly RecentSourceRow[]> {
  if (signal?.aborted) return [];
  return readPage(database, before, signal, settled);
}
