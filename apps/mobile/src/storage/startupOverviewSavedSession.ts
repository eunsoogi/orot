import { observeColdOverview } from '../appEntry/coldOverviewTrace';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import type { ProviderSelection } from '../providers/selection/types';
import { createNativeProtectedDataWitness } from './nativeProtectedData';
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
  const { rows } = await tx.execute(projection, [
    model.providerId,
    model.modelId,
  ]);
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
      current: () => boolean;
      confirm: () => Promise<boolean>;
      retire: () => void;
    }>
  | Readonly<{ status: 'unavailable' }>;

/** Existing configured display only. The caller supplies the already
 * prepared canonical facade: this function cannot open/repair storage,
 * create or adopt a conversation, resolve a provider, or grant dispatch. */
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
    const protection = createNativeProtectedDataWitness();
    if (!protection) return unavailable;
    register(providerSelectionStore.subscribeChanges(retire));
    // The OS decides the file's availability. Scene activation can arrive
    // after the database and selected session are ready to read.
    register(protection.subscribeToLoss(retire, false));
    const eligible = () =>
      !retired && !signal.aborted && selection() && isCurrentDatabase(database);
    if (!eligible()) return unavailable;
    epoch = acquireIndependentReadEpoch(database);
    if (!epoch) {
      // Wait for admitted startup writes on this owner before taking a proof.
      // Never reborrow after a captured display epoch has been retired.
      if (
        !(await protection.confirmAvailable()) ||
        !eligible() ||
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
      epoch = acquireIndependentReadEpoch(database);
      if (!epoch) return unavailable;
    }
    const current = () => eligible() && epoch?.current() === true;
    const confirmNative = async () =>
      current() && (await protection.confirmAvailable()) && current();
    const stopMutation = epoch.beforeDispatch(retire);
    if (!stopMutation) return unavailable;
    register(stopMutation);
    if (
      !(await observeColdOverview(
        'savedReports',
        'protection',
        confirmNative,
        value => (value ? 'completed' : 'unavailable'),
      ))
    )
      return unavailable;
    const model = await providerSelectionStore.load();
    if (!model || !current()) return unavailable;
    const originalRevision = await externalRevision(database);
    if (originalRevision === undefined || !current()) return unavailable;
    // One statement reads the pointer, generation and session atomically. The
    // read epoch and external revision still fence writes before publication.
    const lease: DisplayLease | undefined = await exactSession(database, model);
    const verify = async () =>
      current() &&
      (await externalRevision(database)) === originalRevision &&
      (await confirmNative());
    if (!lease || !(await verify())) return unavailable;
    liveResult = true;
    return {
      status: 'admitted',
      lease,
      current,
      confirm: async () => {
        try {
          if (await verify()) return true;
        } catch {
          // An indeterminate reader is not reusable.
        }
        retire();
        return false;
      },
      retire,
    };
  } catch {
    return unavailable;
  } finally {
    if (!liveResult) retire();
  }
}
