import { observeColdOverview } from '../appEntry/coldOverviewTrace';
import {
  isOverviewKeychainTemporarilyLocked,
  type ObserveOverviewProtectionRefusal,
} from './overviewKeychainReadiness';
import { projectOverviewDisplaySteps } from '../routes/overview/overviewDisplaySteps';
import type { OverviewStepReadPlan } from '../routes/overview/overviewStepReadPlan';
import type { OverviewProjectionPublication } from './overviewReadContinuity';
import { readSelectedOverviewWorkoutDurationEvidence } from '../routes/overview/selectedOverviewWorkoutDurationEvidence';
import { readSelectedOverviewSleepEpisode } from '../routes/overview/selectedOverviewSleepEpisode';
import { readSelectedOverviewBodyMass } from '../routes/overview/selectedOverviewBodyMass';
import { readSelectedOverviewStepChange } from '../routes/overview/selectedOverviewStepChange';
import { readSelectedOverviewStepEvidence } from '../routes/overview/selectedOverviewStepEvidence';
import { readSelectedOverviewHeartRate } from '../routes/overview/selectedOverviewHeartRate';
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
import { awaitInitialProtectedForeground } from './nativeProtectedData';
import type { OverviewReadOutcome } from '../routes/overview/independentOverviewSnapshot';
import {
  protectedOverviewUnavailable,
  readSecureOverviewProjection,
  type OpenOverviewReborrow,
} from './readSecureOverviewProjection';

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
    onInitialProtectionDenied?: ObserveOverviewProtectionRefusal,
    reborrow?: OpenOverviewReborrow,
    retryInitialContention = false,
  ): Promise<OverviewReadOutcome> => {
    if (signal.aborted) return 'discarded';
    if (Platform.OS !== 'ios') return 'unavailable';
    // Do not spend the chart's recovery attempts before this process has an
    // actual foreground phase. The independent native witness still gates SQL.
    if (
      protectedChart &&
      AppState.currentState !== 'active' &&
      !(await observeColdOverview(
        'ordinary',
        'foreground',
        () => awaitInitialProtectedForeground(signal),
        ready => (ready ? 'completed' : 'discarded'),
      ))
    )
      return 'discarded';
    await (protectedChart
      ? observeColdOverview('ordinary', 'owner', readyWriter)
      : readyWriter());
    const owner = currentWriter();
    if (!owner || !isSQLCipher())
      return protectedChart ? protectedOverviewUnavailable() : 'unavailable';
    const ownerIsCurrent = () => currentWriter() === owner;
    let encryptionKey: string | null;
    try {
      encryptionKey = await (protectedChart
        ? observeColdOverview('ordinary', 'key', readExistingKey, value =>
            value ? 'completed' : 'unavailable',
          )
        : readExistingKey());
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
      open: () =>
        openProtectedOverviewReader(name, encryptionKey, protectedChart),
      project,
      signal,
      publish,
      protectedChart,
      retryInitialContention,
      onInitialProtectionDenied,
      reborrow,
    });
  };
  const chart =
    (mode: 'ordinary' | 'initial' | 'committed') =>
    (
      now: Date,
      signal: AbortSignal,
      publish: OverviewProjectionPublication<SelectedOverviewSnapshot>,
      onInitialProtectionDenied?: ObserveOverviewProtectionRefusal,
      reborrow?: OpenOverviewReborrow,
    ) =>
      run(
        tx => readSelectedOverviewProjection(tx, now, mode !== 'ordinary'),
        signal,
        publish,
        true,
        onInitialProtectionDenied,
        reborrow,
        mode === 'initial',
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
  const readDisplaySteps = (
    plan: OverviewStepReadPlan,
    signal: AbortSignal,
    publish: OverviewProjectionPublication<
      Awaited<ReturnType<typeof projectOverviewDisplaySteps>>
    >,
  ) => run(tx => projectOverviewDisplaySteps(tx, plan), signal, publish, true);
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
  const readHeartRate = (
    now: Date,
    signal: AbortSignal,
    publish: (
      value: Awaited<ReturnType<typeof readSelectedOverviewHeartRate>>,
    ) => void,
    category?: Parameters<typeof readSelectedOverviewHeartRate>[3],
  ) =>
    run(
      tx => readSelectedOverviewHeartRate(tx, now, signal, category),
      signal,
      publish,
    );
  return Object.assign(chart('ordinary'), {
    readInitial: chart('initial'),
    readCommitted: chart('committed'),
    readHeartRate,
    readSleepEpisode,
    readWorkoutDuration,
    readBodyMass,
    readWorkoutChoice,
    readSteps,
    readDisplaySteps,
    readStepChange,
  });
}
