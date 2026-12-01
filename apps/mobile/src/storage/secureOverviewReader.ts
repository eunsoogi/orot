import { readSelectedOverviewWorkoutDurationEvidence } from '../routes/overview/selectedOverviewWorkoutDurationEvidence';
import { readSelectedOverviewSleepEpisode } from '../routes/overview/selectedOverviewSleepEpisode';
import { readSelectedOverviewBodyMass } from '../routes/overview/selectedOverviewBodyMass';
import { readSelectedOverviewStepChange } from '../routes/overview/selectedOverviewStepChange';
import { readSelectedOverviewStepEvidence } from '../routes/overview/selectedOverviewStepEvidence';
import { AppState, Platform } from 'react-native';
import { isSQLCipher, type DB } from '@op-engineering/op-sqlite';
import type { SqlExecutor } from '@orot/storage';
import { openProtectedOverviewReader } from './openProtectedOverviewReader';
import {
  isOverviewKeychainTemporarilyLocked,
  type ObserveOverviewProtectionRefusal,
} from './overviewKeychainReadiness';
import {
  readSelectedOverviewProjection,
  readOverviewPreferenceProof,
  type SelectedOverviewSnapshot,
} from '../routes/overview/selectedOverviewSnapshot';
import {
  selectedWorkoutChoiceProof,
  type WorkoutChoiceReceipt,
} from '../routes/overview/earlyWorkoutChoice';
import {
  awaitInitialProtectedForeground,
  createNativeProtectedDataWitness,
} from './nativeProtectedData';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
} from './protectedReadEpoch';
import {
  readIndependentOverviewSnapshot,
  type OverviewReadOutcome,
} from '../routes/overview/independentOverviewSnapshot';
function protectedOverviewUnavailable(): never {
  throw new Error('Protected Overview read unavailable.');
}
async function readSecureOverviewProjection<T>(input: {
  owner: DB;
  ownerIsCurrent: () => boolean;
  open: Parameters<typeof readIndependentOverviewSnapshot>[0];
  project: (tx: SqlExecutor) => Promise<T>;
  signal: AbortSignal;
  publish: (value: T) => void;
  protectedChart: boolean;
  onInitialProtectionDenied?: ObserveOverviewProtectionRefusal | undefined;
}): Promise<OverviewReadOutcome> {
  const protection = createNativeProtectedDataWitness();
  const unavailable = () =>
    input.protectedChart
      ? protectedOverviewUnavailable()
      : ('unavailable' as const);
  if (!protection) return unavailable();
  let epoch: ReturnType<typeof acquireIndependentReadEpoch>;
  const admission = new AbortController();
  const abort = () => admission.abort();
  input.signal.addEventListener('abort', abort, { once: true });
  if (input.signal.aborted) abort();
  let unsubscribe: (() => void) | undefined;
  const current = () =>
    !admission.signal.aborted &&
    protection.isForeground() &&
    input.ownerIsCurrent() &&
    (epoch?.current() ?? true);
  const confirm = protection.confirmAvailable;
  try {
    unsubscribe = protection.subscribeToLoss(abort);
    if (!current()) return 'discarded';
    const availability = await protection.readAvailability();
    if (!current()) return 'discarded';
    if (availability === false)
      input.onInitialProtectionDenied?.(input.ownerIsCurrent);
    if (availability !== true) return 'discarded';
    epoch = acquireIndependentReadEpoch(input.owner);
    if (!epoch) {
      if (!input.protectedChart) return unavailable();
      // Wait for the exact startup writer receipt, never an unconfirmed writer.
      const settlement = await awaitIndependentReadSettlementResult(
        input.owner,
        undefined,
        admission.signal,
      );
      if (!current()) return 'discarded';
      if (settlement !== 'settled') return protectedOverviewUnavailable();
      epoch = acquireIndependentReadEpoch(input.owner);
      if (!epoch || !(await confirm()) || !current()) return 'discarded';
    }
    if (!current()) return 'discarded';
    const physicalReader = epoch.beginPhysicalReader();
    if (!physicalReader) return 'discarded';
    const outcome = await readIndependentOverviewSnapshot(
      input.open,
      current,
      confirm,
      input.project,
      input.publish,
      physicalReader,
    );
    return outcome === 'unavailable' ? unavailable() : outcome;
  } finally {
    input.signal.removeEventListener('abort', abort);
    epoch?.dispose();
    unsubscribe?.();
  }
}
/** Use the same noncreating credential, database name and iOS path as the
 * writer. The projection caller can neither change the open flags nor keep
 * the independently keyed handle. */
export function createSecureOverviewReader(
  readyWriter: () => Promise<unknown>,
  currentWriter: () => DB | null,
  readExistingKey: () => Promise<string | null>,
  name: string,
) {
  const run = async <T>(
    project: (tx: SqlExecutor) => Promise<T>,
    signal: AbortSignal,
    publish: (value: T) => void,
    protectedChart = false,
    onInitialProtectionDenied?: ObserveOverviewProtectionRefusal,
  ): Promise<OverviewReadOutcome> => {
    if (signal.aborted) return 'discarded';
    if (Platform.OS !== 'ios') return 'unavailable';
    if (
      protectedChart &&
      AppState.currentState !== 'active' &&
      !(await awaitInitialProtectedForeground(signal))
    )
      return 'discarded';
    await readyWriter();
    const owner = currentWriter();
    if (!owner || !isSQLCipher())
      return protectedChart ? protectedOverviewUnavailable() : 'unavailable';
    const ownerIsCurrent = () => currentWriter() === owner;
    let encryptionKey: string | null;
    try {
      encryptionKey = await readExistingKey();
    } catch (error) {
      if (
        protectedChart &&
        !signal.aborted &&
        ownerIsCurrent() &&
        AppState.currentState === 'active' &&
        isOverviewKeychainTemporarilyLocked(error)
      )
        onInitialProtectionDenied?.(ownerIsCurrent);
      return 'discarded';
    }
    if (!encryptionKey || !ownerIsCurrent() || signal.aborted)
      return 'discarded';
    return readSecureOverviewProjection({
      owner,
      ownerIsCurrent,
      open: () => openProtectedOverviewReader(name, encryptionKey),
      project,
      signal,
      publish,
      protectedChart,
      onInitialProtectionDenied,
    });
  };
  const readOverview = (
    now: Date,
    signal: AbortSignal,
    publish: (value: SelectedOverviewSnapshot) => void,
    onInitialProtectionDenied?: ObserveOverviewProtectionRefusal,
  ) =>
    run(
      tx => readSelectedOverviewProjection(tx, now),
      signal,
      publish,
      true,
      onInitialProtectionDenied,
    );
  const readWorkoutChoice = (
    signal: AbortSignal,
    publish: (receipt: WorkoutChoiceReceipt) => void,
  ) =>
    run(readOverviewPreferenceProof, signal, preference => {
      const receipt = selectedWorkoutChoiceProof(preference);
      if (receipt) publish(receipt);
    });
  const readSteps = (
    now: Date,
    signal: AbortSignal,
    publish: (
      value: Awaited<ReturnType<typeof readSelectedOverviewStepEvidence>>,
    ) => void,
  ) =>
    run(
      tx => readSelectedOverviewStepEvidence(tx, now, signal),
      signal,
      publish,
    );
  const readStepChange = (
    now: Date,
    signal: AbortSignal,
    publish: (
      value: Awaited<ReturnType<typeof readSelectedOverviewStepChange>>,
    ) => void,
    metric?: Parameters<typeof readSelectedOverviewStepChange>[3],
  ) =>
    run(
      tx => readSelectedOverviewStepChange(tx, now, signal, metric),
      signal,
      publish,
    );
  const readBodyMass = (
    now: Date,
    signal: AbortSignal,
    publish: (
      value: Awaited<ReturnType<typeof readSelectedOverviewBodyMass>>,
    ) => void,
  ) =>
    run(tx => readSelectedOverviewBodyMass(tx, now, signal), signal, publish);
  const readSleepEpisode = (
    now: Date,
    signal: AbortSignal,
    publish: (
      value: Awaited<ReturnType<typeof readSelectedOverviewSleepEpisode>>,
    ) => void,
  ) =>
    run(
      tx => readSelectedOverviewSleepEpisode(tx, now, signal),
      signal,
      publish,
    );
  const readWorkoutDuration = (
    now: Date,
    signal: AbortSignal,
    publish: (
      value: Awaited<
        ReturnType<typeof readSelectedOverviewWorkoutDurationEvidence>
      >,
    ) => void,
  ) =>
    run(
      tx => readSelectedOverviewWorkoutDurationEvidence(tx, now, signal),
      signal,
      publish,
    );
  return Object.assign(readOverview, {
    readSleepEpisode,
    readWorkoutDuration,
    readBodyMass,
    readWorkoutChoice,
    readSteps,
    readStepChange,
  });
}
