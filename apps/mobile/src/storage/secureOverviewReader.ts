import { readSelectedOverviewWorkoutDurationEvidence } from '../routes/overview/selectedOverviewWorkoutDurationEvidence';
import { readSelectedOverviewSleepEpisode } from '../routes/overview/selectedOverviewSleepEpisode';
import { readSelectedOverviewBodyMass } from '../routes/overview/selectedOverviewBodyMass';
import { readSelectedOverviewStepChange } from '../routes/overview/selectedOverviewStepChange';
import { readSelectedOverviewStepEvidence } from '../routes/overview/selectedOverviewStepEvidence';
import { Platform } from 'react-native';
import {
  IOS_LIBRARY_PATH,
  isSQLCipher,
  open,
  type DB,
} from '@op-engineering/op-sqlite';
import type { SqlExecutor } from '@orot/storage';
import {
  readSelectedOverviewProjection,
  readOverviewPreferenceProof,
  type SelectedOverviewSnapshot,
} from '../routes/overview/selectedOverviewSnapshot';
import {
  selectedWorkoutChoiceProof,
  type WorkoutChoiceReceipt,
} from '../routes/overview/earlyWorkoutChoice';
import { createNativeProtectedDataWitness } from './nativeProtectedData';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
} from './protectedReadEpoch';
import {
  readIndependentOverviewSnapshot,
  type OverviewReadOutcome,
} from '../routes/overview/independentOverviewSnapshot';

const foregroundSettlementBudgetMs = 2_500;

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
  open: () => DB;
  project: (tx: SqlExecutor) => Promise<T>;
  signal: AbortSignal;
  publish: (value: T) => void;
  protectedChart: boolean;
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
    if (!current() || !(await confirm()) || !current()) return 'discarded';
    epoch = acquireIndependentReadEpoch(input.owner);
    if (!epoch) {
      if (!input.protectedChart) return unavailable();
      const settlement = await awaitIndependentReadSettlementResult(
        input.owner,
        foregroundSettlementBudgetMs,
        admission.signal,
      );
      if (!current()) return 'discarded';
      if (settlement !== 'settled') return protectedOverviewUnavailable();
      // Check after settlement on the same owner, before the independently keyed
      // reader can open. Any next writer invalidates the newly borrowed epoch.
      epoch = acquireIndependentReadEpoch(input.owner);
      if (!epoch || !(await confirm()) || !current()) return 'discarded';
    }
    const outcome = await readIndependentOverviewSnapshot(
      input.open,
      current,
      confirm,
      input.project,
      input.publish,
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
  ): Promise<OverviewReadOutcome> => {
    if (signal.aborted) return 'discarded';
    if (Platform.OS !== 'ios') return 'unavailable';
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
      open: () =>
        open({
          name,
          location: IOS_LIBRARY_PATH,
          encryptionKey: key,
          readOnly: true,
          failOnCreate: true,
        }),
      project,
      signal,
      publish,
      protectedChart,
    });
  };
  const readOverview = (
    now: Date,
    signal: AbortSignal,
    publish: (value: SelectedOverviewSnapshot) => void,
  ) =>
    run(tx => readSelectedOverviewProjection(tx, now), signal, publish, true);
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
