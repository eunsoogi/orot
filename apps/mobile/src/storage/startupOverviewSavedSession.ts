import { observeColdOverview } from '../appEntry/coldOverviewTrace';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import type { ProviderSelection } from '../providers/selection/types';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
} from './protectedReadEpoch';

type DisplayLease = Readonly<{
  id: string;
  version: number;
  generation: number;
}>;

const projection = `SELECT s.id, s.version, g.generation
  FROM conversation_active_model m
  JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=m.generation
  JOIN conversation_artifact_sessions s ON s.id=m.session_id AND s.generation=g.generation
  WHERE m.singleton=1 AND m.provider_id=? AND m.model_id=? AND s.hidden=0
  AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id=s.id)`;

async function exactSession(tx: SqlExecutor, model: ProviderSelection) {
  // The pointer table is created with the first saved conversation. Before
  // that, the archive verifiably has no session and so no saved report.
  const pointer = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_active_model'",
  );
  if (!pointer.rows.length) return null;
  const { rows } = await tx.execute(projection, [
    model.providerId,
    model.modelId,
  ]);
  if (!rows.length) return null;
  const { id, version, generation } = rows[0] ?? {};
  if (
    rows.length === 1 &&
    typeof id === 'string' &&
    id.length > 0 &&
    typeof version === 'number' &&
    Number.isSafeInteger(version) &&
    version >= 0 &&
    typeof generation === 'number' &&
    Number.isSafeInteger(generation) &&
    generation >= 0
  )
    return { id, version, generation };
}

async function externalRevision(database: SqlDatabase) {
  const { rows } = await database.execute('PRAGMA data_version');
  const value = rows[0]?.data_version;
  if (
    rows.length === 1 &&
    typeof value === 'number' &&
    Number.isSafeInteger(value)
  )
    return value;
}

type DisplayRead =
  | Readonly<{
      status: 'admitted';
      lease: DisplayLease;
      /** The startup owner (database and provider selection) still applies. */
      current: () => boolean;
      /** No write has dispatched since admission. This only decides whether
       * a live widget may adopt the startup result instead of reading again;
       * it never makes an already read result a failure. */
      unchanged: () => boolean;
      confirm: () => Promise<boolean>;
      retire: () => void;
    }>
  // The selected model has no saved conversation, so it has no saved report.
  | Readonly<{ status: 'none' }>
  | Readonly<{ status: 'unavailable' }>;

/** Existing configured display only. The caller supplies the already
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
}: {
  database: SqlDatabase;
  isCurrentDatabase: (candidate: SqlDatabase) => boolean;
  signal: AbortSignal;
  onRetired?: () => void;
}): Promise<DisplayRead> {
  const unavailable = { status: 'unavailable' } as const;
  if (signal.aborted || !isCurrentDatabase(database)) return unavailable;
  const selection = providerSelectionStore.liveWitness();
  if (!selection) return unavailable;
  let epoch: ReturnType<typeof acquireIndependentReadEpoch>;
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
    epoch?.dispose();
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
    const acquireAfterSettlement = () => {
      epoch ??= acquireIndependentReadEpoch(database);
      return epoch !== undefined;
    };
    // Wait for admitted startup writes on this owner so the read never
    // observes an open transaction. An unconfirmed write settlement is a real
    // storage failure and stays unavailable.
    if (
      !acquireAfterSettlement() &&
      (!eligible() ||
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
        !eligible())
    )
      return unavailable;
    acquireAfterSettlement();
    const current = eligible;
    // Record (never retire on) a later write: a live widget then reads again
    // instead of adopting this result.
    let changed = false;
    const stopWatch = epoch?.beforeDispatch(() => {
      changed = true;
    });
    if (stopWatch) register(stopWatch);
    else changed = true;
    const model = await providerSelectionStore.load();
    if (!model || !current()) return unavailable;
    // Another connection's commit changes data_version. Like a guarded
    // write, it only stops the live widget from adopting this result.
    const originalRevision = await externalRevision(database);
    if (originalRevision === undefined || !current()) return unavailable;
    // One statement reads the pointer, generation and session atomically.
    const lease = await exactSession(database, model);
    if (!current() || lease === undefined) return unavailable;
    if (lease === null) return { status: 'none' };
    liveResult = true;
    return {
      status: 'admitted',
      lease,
      current,
      unchanged: () => current() && !changed && epoch?.current() === true,
      // True while the startup owner applies. It never fails the display;
      // an external commit or an unreadable revision only marks it changed.
      confirm: async () => {
        if (!current()) return false;
        try {
          if ((await externalRevision(database)) !== originalRevision)
            changed = true;
        } catch {
          changed = true;
        }
        return current();
      },
      retire,
    };
  } catch {
    return unavailable;
  } finally {
    if (!liveResult) retire();
  }
}
