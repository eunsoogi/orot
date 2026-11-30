import {
  bindOverviewReadContinuity,
  type OverviewProjectionPublication,
} from './overviewReadContinuity';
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
  // "unavailable" is the caller's opt-in to the compatibility writer fallback.
  // Native iOS protection failures must not use that unprotected path.
  throw new Error('Protected Overview read unavailable.');
}

/** The key-capable secure opener calls this narrow chart reader only after
 * existing writer initialization. No source/agent repository is exposed. */
async function readSecureOverviewProjection<T>(input: {
  owner: DB;
  ownerIsCurrent: () => boolean;
  open: Parameters<typeof readIndependentOverviewSnapshot>[0];
  project: (tx: SqlExecutor) => Promise<T>;
  signal: AbortSignal;
  publish: OverviewProjectionPublication<T>;
  protectedChart: boolean;
  onInitialProtectionDenied?: (() => void) | undefined;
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
    if (availability === false) input.onInitialProtectionDenied?.();
    if (availability !== true) return 'discarded';
    epoch = acquireIndependentReadEpoch(input.owner);
    if (!epoch) {
      if (!input.protectedChart) return unavailable();
      // Startup writers can outlast the chart transition. This mounted read
      // waits for the same writer receipt until its foreground lease ends; a
      // detached or unconfirmed writer remains a terminal refusal.
      const settlement = await awaitIndependentReadSettlementResult(
        input.owner,
        undefined,
        admission.signal,
      );
      if (!current()) return 'discarded';
      if (settlement !== 'settled') return protectedOverviewUnavailable();
      // Check after settlement on the same owner, before the independently keyed
      // reader can open. Any next writer invalidates the newly borrowed epoch.
      epoch = acquireIndependentReadEpoch(input.owner);
      if (!epoch || !(await confirm()) || !current()) return 'discarded';
    }
    if (!current()) return 'discarded';
    const physicalReader = epoch.beginPhysicalReader();
    if (!physicalReader) return 'discarded';
    const snapshot = bindOverviewReadContinuity(input, confirm);
    const outcome = await readIndependentOverviewSnapshot(
      input.open,
      current,
      snapshot.confirm,
      input.project,
      snapshot.publish,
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
    publish: OverviewProjectionPublication<T>,
    protectedChart = false,
    onInitialProtectionDenied?: () => void,
  ): Promise<OverviewReadOutcome> => {
    if (signal.aborted) return 'discarded';
    if (Platform.OS !== 'ios') return 'unavailable';
    // Do not spend the chart's recovery attempts before this process has an
    // actual foreground phase. The independent native witness still gates SQL.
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
    let encryptionKey: string | null;
    try {
      encryptionKey = await readExistingKey();
    } catch {
      return 'discarded';
    }
    if (!encryptionKey || owner !== currentWriter() || signal.aborted)
      return 'discarded';
    const key = encryptionKey;
    return readSecureOverviewProjection({
      owner,
      ownerIsCurrent: () => currentWriter() === owner,
      open: () => openProtectedOverviewReader(name, key),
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
    publish: OverviewProjectionPublication<SelectedOverviewSnapshot>,
    onInitialProtectionDenied?: () => void,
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
  ) =>
    run(tx => readSelectedOverviewStepChange(tx, now, signal), signal, publish);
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
