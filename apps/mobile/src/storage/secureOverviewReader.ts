import { bindOverviewComparisonOwner } from '../routes/overview/overviewComparisonSource';
import { createSecureOverviewComparisonSourceRead } from './secureOverviewComparisonSourceRead';
import { readOverviewStepsClockFacet } from '../routes/overview/readOverviewStepsClockFacet';
import { createSecureOverviewChartReads } from './secureOverviewChartReads';
import { createSecureOverviewEvidenceReads } from './secureOverviewEvidenceReads';
import { observeColdOverview } from '../appEntry/coldOverviewTrace';
import {
  isOverviewKeychainTemporarilyLocked,
  type ObserveOverviewProtectionRefusal,
} from './overviewKeychainReadiness';
import { projectOverviewDisplaySteps } from '../routes/overview/overviewDisplaySteps';
import type { OverviewStepReadPlan } from '../routes/overview/overviewStepReadPlan';
import type { OverviewProjectionPublication } from './overviewReadContinuity';
import type { OverviewReadScope } from './secureOverviewSelectedChartRead';
import { AppState, Platform } from 'react-native';
import { isSQLCipher, type DB } from '@op-engineering/op-sqlite';
import type { SqlExecutor } from '@orot/storage';
import { openProtectedOverviewReader } from './openProtectedOverviewReader';
import { awaitInitialProtectedForeground } from './nativeProtectedData';
import type { OverviewReadOutcome } from '../routes/overview/independentOverviewSnapshot';
import { readForOverviewAnswer } from './overviewAnswerReads';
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
    scope?: OverviewReadScope,
  ): Promise<OverviewReadOutcome> => {
    if (signal.aborted || scope?.current?.() === false) return 'discarded';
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
    const ownerIsCurrent = () =>
      currentWriter() === owner && scope?.current?.() !== false;
    if (!ownerIsCurrent()) return 'discarded';
    scope?.beforeRead?.(owner);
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
    const source = {
      owner,
      ownerIsCurrent,
      signal,
      open: () =>
        openProtectedOverviewReader(name, encryptionKey, protectedChart),
    };
    return readForOverviewAnswer(scope?.answer, source, open =>
      readSecureOverviewProjection({
        owner,
        ownerIsCurrent,
        open,
        project: async tx => {
          // The stored finding survives ordinary tab/phase changes; only its
          // canonical database owner can grant a later source read.
          bindOverviewComparisonOwner(tx, () => currentWriter() === owner);
          return project(tx);
        },
        signal,
        publish,
        protectedChart,
        retryInitialContention,
        onInitialProtectionDenied,
        reborrow,
      }),
    );
  };
  const {
    chart,
    readSleepDisplay,
    readBodyMassDisplay,
    readWorkoutsDisplay,
    readBloodPressureDisplay,
  } = createSecureOverviewChartReads(run);
  const readDisplaySteps = (
    plan: OverviewStepReadPlan,
    signal: AbortSignal,
    publish: OverviewProjectionPublication<
      Awaited<ReturnType<typeof projectOverviewDisplaySteps>>
    >,
  ) => run(tx => projectOverviewDisplaySteps(tx, plan), signal, publish, true);
  const readStepsClockDisplay = (
    now: Date,
    signal: AbortSignal,
    current: () => boolean,
    expected: string | null,
    publish: OverviewProjectionPublication<
      Awaited<ReturnType<typeof readOverviewStepsClockFacet>>
    >,
  ) =>
    run(
      tx =>
        expected === null
          ? Promise.resolve(undefined)
          : readOverviewStepsClockFacet(
              tx,
              now,
              expected,
              () => !signal.aborted && current(),
            ),
      signal,
      publish,
      true,
      undefined,
      undefined,
      false,
      { current },
    );
  return Object.assign(chart('ordinary'), {
    readComparisonSource: createSecureOverviewComparisonSourceRead(run),
    readInitial: chart('initial'),
    readCommitted: chart('committed'),
    ...createSecureOverviewEvidenceReads(run),
    readSleepDisplay,
    readBodyMassDisplay,
    readWorkoutsDisplay,
    readStepsClockDisplay,
    readBloodPressureDisplay,
    readDisplaySteps,
  });
}
