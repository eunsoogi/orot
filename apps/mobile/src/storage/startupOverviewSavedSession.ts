import { reportOverviewRead } from './overviewReadDiagnostics';
import {
  beginColdOverviewSpan,
  observeColdOverview,
} from '../appEntry/coldOverviewTrace';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { awaitIndependentReadSettlementResult } from './protectedReadEpoch';
import { sharedDatabaseReadSection } from './exclusiveDatabaseSection';
import { subscribeConversationVisibility } from './conversationVisibilityEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
  sourceDeletionDetailsInDispatch,
  type LocalSourceDeletionOrigin,
  type SourceDeletionDetails,
} from './localDataClearEvents';
type DisplayLease = Readonly<{
  id: string;
  version: number;
  generation: number;
}>;

// The latest conversation (the singleton pointer), whichever model it was
// created for: saved reports are shown whichever model saved them (#3150), so
// a selected model whose conversation is not created yet is not an absence.
const projection = `SELECT m.session_id AS id, s.version, g.generation, s.id IS NULL AS removed
  FROM conversation_active_model m
  JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=m.generation
  LEFT JOIN conversation_artifact_sessions s ON s.id=m.session_id AND s.generation=g.generation
  WHERE m.singleton=1 AND (
    (s.hidden=0 AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id=m.session_id))
    OR (s.id IS NULL AND EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id=m.session_id))
  )`;

async function exactSession(tx: SqlExecutor, current: () => boolean) {
  if (!current()) return undefined;
  // The pointer table is created with the first saved conversation. Before
  // that, the archive verifiably has no session and so no saved report.
  const pointer = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_active_model'",
  );
  if (!current()) return undefined;
  if (!pointer.rows.length) return null;
  const { rows } = await tx.execute(projection);
  if (!rows.length) return null;
  const { id, version, generation, removed } = rows[0] ?? {};
  if (
    rows.length === 1 &&
    typeof id === 'string' &&
    id.length > 0 &&
    typeof generation === 'number' &&
    Number.isSafeInteger(generation) &&
    generation >= 0
  ) {
    // The exact deletion tombstone admits only the saved-display search.
    // It cannot supply a live lease or allow a handoff to a model session.
    if (removed === 1 && version === null) return 'deleted-selection' as const;
    if (
      removed === 0 &&
      typeof version === 'number' &&
      Number.isSafeInteger(version) &&
      version >= 0
    )
      return { id, version, generation };
  }
}

type DisplayRead =
  | Readonly<
      (
        | { status: 'admitted'; lease: DisplayLease }
        | { status: 'deleted-selection' }
      ) & {
        /** The startup owner (database and provider selection) still applies. */
        current: () => boolean;
        /** No committed deletion, local data clear or conversation visibility
         * change since admission. Only then may a live widget adopt the
         * startup result without reading; unrelated writes do not count. */
        unchanged: () => boolean;
        confirm: () => Promise<boolean>;
        /** Also follow visibility changes of a displayed predecessor session. */
        watchSession: (sessionId: string) => void;
        retire: () => void;
      }
    >
  // No visible conversation, so no saved report. It still follows
  // committed visibility changes, so a new saved report can appear.
  | Readonly<{ status: 'none'; retire: () => void }>
  | Readonly<{ status: 'unavailable' }>;

/** Saved display only, independent of the configured provider. The caller supplies the already
 * prepared canonical facade: this function cannot open/repair storage,
 * create or adopt a conversation, resolve a provider, or grant dispatch.
 *
 * Ordinary app work (HealthKit import, conversation and tool-call
 * persistence, schema setup) commits unrelated rows during cold launch. Such
 * a write is not a read failure, so it does not retire this display owner;
 * only a provider-selection change, a replaced database owner, or abort does.
 * Writes are serialized against reads by the guarded database admission. */
export async function readStartupOverviewSavedSession({
  database,
  isCurrentDatabase,
  signal,
  onRetired,
  onChanged,
  sourceDeletionAffects,
}: {
  database: SqlDatabase;
  isCurrentDatabase: (candidate: SqlDatabase) => boolean;
  signal: AbortSignal;
  onRetired?: () => void;
  /** A committed deletion, a clear, or a visibility change of any
   * conversation (the latest saved report can live in any, #3150). The
   * displayed startup result may be stale and should be read again. */
  onChanged?: () => void;
  /** Whether a committed source deletion removed a displayed report, from
   * the event alone (deleted record IDs and the event's details). When it
   * returns false nothing is read again. Without it every source deletion
   * counts as a change. */
  sourceDeletionAffects?: (
    origin: LocalSourceDeletionOrigin,
    ids: ReadonlySet<string> | undefined,
    details: SourceDeletionDetails | undefined,
  ) => boolean;
}): Promise<DisplayRead> {
  const unavailable = { status: 'unavailable' } as const;
  if (signal.aborted || !isCurrentDatabase(database)) return unavailable;
  const selection = providerSelectionStore.liveWitness();
  if (!selection) return unavailable;
  const admission = new AbortController();
  let retired = false;
  let liveResult = false;
  const cleanup: Array<() => void> = [];
  const retire = () => {
    if (retired) return;
    retired = true;
    admission.abort();
    signal.removeEventListener('abort', retire);
    for (const stop of cleanup.splice(0)) stop();
    if (liveResult) onRetired?.();
  };
  const register = (stop: () => void) => {
    if (retired) stop();
    else cleanup.push(stop);
  };
  signal.addEventListener('abort', retire, { once: true });
  try {
    register(providerSelectionStore.subscribeChanges(retire));
    const eligible = () =>
      !retired && !signal.aborted && selection() && isCurrentDatabase(database);
    if (!eligible()) return unavailable;
    // Wait for admitted startup writes on this owner so the read never
    // observes an open transaction. An unconfirmed write settlement is a real
    // storage failure and stays unavailable.
    if (
      (await observeColdOverview(
        'savedReports',
        'writer',
        () =>
          awaitIndependentReadSettlementResult(
            database,
            undefined,
            admission.signal,
          ),
        value => (value === 'settled' ? 'completed' : 'unavailable'),
      )) !== 'settled' ||
      !eligible()
    )
      return unavailable;
    const current = eligible;
    // Product deletion, clear and conversation-hiding paths announce their
    // commits. Such an event (never an unrelated write) withholds handoff and
    // asks the startup preview to read again, so a removed report is not
    // left on screen.
    let changed = false;
    const seen = new Set<string>();
    const mark = () => {
      if (retired) return;
      changed = true;
      onChanged?.();
    };
    register(
      subscribeLocalSourceDeletion((origin, ids) => {
        if (
          !sourceDeletionAffects ||
          sourceDeletionAffects(origin, ids, sourceDeletionDetailsInDispatch())
        )
          mark();
      }),
    );
    register(subscribeLocalDataClear(mark));
    register(
      subscribeConversationVisibility(session => {
        if (session !== undefined) seen.add(session);
        // #3150: the latest saved report can live in any conversation, so
        // hiding or restoring any conversation can change what is shown.
        mark();
      }),
    );
    if (!current()) return unavailable;
    // The sealed local archive supplies display authority. The mutation
    // witness retires this lease on provider edits, but a Keychain credential
    // read neither scopes the projection nor authorizes viewing a saved report.
    // Hold one ordinary read admission for both dependent statements. A
    // queued unrelated writer must not split the catalog and pointer lookup.
    const read = sharedDatabaseReadSection(database);
    if (!read) return unavailable;
    const lease = await observeColdOverview(
      'savedReports',
      'projection',
      () => {
        const admitted = beginColdOverviewSpan('savedReports', 'wait');
        return read(executor => {
          admitted?.('completed');
          return observeColdOverview('savedReports', 'run', () =>
            exactSession(executor, current),
          );
        });
      },
      value =>
        value === undefined
          ? 'unavailable'
          : value === null
            ? 'verified-empty'
            : 'completed',
    );
    if (!current() || lease === undefined) return unavailable;
    liveResult = true;
    if (lease === null) return { status: 'none', retire };
    return {
      ...(lease === 'deleted-selection'
        ? { status: 'deleted-selection' as const }
        : { status: 'admitted' as const, lease }),
      current,
      unchanged: () => current() && !changed,
      confirm: async () => current(),
      watchSession: sessionId => {
        // A change that committed before the displayed session was known.
        if (seen.has(sessionId)) mark();
      },
      retire,
    };
  } catch (error) {
    reportOverviewRead('startup_session', { error });
    return unavailable;
  } finally {
    if (!liveResult) retire();
  }
}
