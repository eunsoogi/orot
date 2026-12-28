import {
  prepareOverviewWorkoutDurationFact,
  restoreOverviewWorkoutDurationFact,
} from './overviewWorkoutDurationFact';
import { overviewHeartRateSources } from './overviewHeartRateFact';
import {
  prepareOverviewSleepEpisodeFact,
  restoreOverviewSleepEpisodeFact,
} from './overviewSleepEpisodeFact';
import {
  prepareOverviewBodyMassFact,
  restoreOverviewBodyMassFact,
} from './overviewBodyMassFact';
import {
  decodeOverviewStepChangeReceipt,
  overviewComparisonMetrics,
  overviewHeartRateComparisonView,
  prepareOverviewStepChangeFact,
  restoreOverviewStepChangeFact,
  type OverviewComparisonKind,
} from './overviewStepChangeFact';
import type { SqlDatabase } from '@orot/storage';
import type { readIsolatedOverview } from '../../storage/secureDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { bindLocalEncounterProtection } from '../../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  prepareOverviewStepFact,
  restoreOverviewStepFact,
} from './overviewStepFact';

export function createProtectedOverviewStepSource(
  database: SqlDatabase,
  isCurrent: (database: SqlDatabase) => boolean,
  reader: typeof readIsolatedOverview.readSteps,
  comparisonReader?: typeof readIsolatedOverview.readStepChange,
  bodyMassReader?: typeof readIsolatedOverview.readBodyMass,
  sleepReader?: typeof readIsolatedOverview.readSleepEpisode,
  durationReader?: typeof readIsolatedOverview.readWorkoutDuration,
  heartReader?: typeof readIsolatedOverview.readHeartRate,
) {
  let warm: Promise<void> | undefined;
  function owner<T, Kind = never>(
    signal: AbortSignal,
    active: () => boolean,
    projection: (
      asOf: Date,
      signal: AbortSignal,
      publish: (value: T) => void,
      kind: Kind | undefined,
      answer: AbortSignal,
    ) => ReturnType<typeof reader>,
    kind?: Kind,
  ) {
    const native = bindLocalEncounterProtection(conversationExecutionNative());
    if (!native) return;
    const current = () => !signal.aborted && active() && isCurrent(database);
    const protectedDataAvailable = async () =>
      current() &&
      (await native.protectedDataAvailable()) === true &&
      current();
    return {
      signal,
      owner: { current, protectedDataAvailable },
      async read(asOf: Date, demand: AbortSignal) {
        if (demand.aborted || !(await protectedDataAvailable())) return;
        // Schema initialization belongs to the current canonical writer. The
        // isolated projection never opens a fallback or initializes schema.
        warm ??= database
          .transaction(ensureHealthContextGeneration)
          .catch(error => {
            warm = undefined;
            throw error;
          });
        await warm;
        if (demand.aborted || !(await protectedDataAvailable())) return;
        let prepared: T | undefined;
        // `signal` is the turn that owns this source. Its reads share one
        // connection until the answer ends; each still reads again.
        const publish = (result: T) => {
          prepared = result;
        };
        const status = await projection(asOf, demand, publish, kind, signal);
        return status === 'published' &&
          !demand.aborted &&
          (await protectedDataAvailable())
          ? prepared
          : undefined;
      },
    };
  }
  const heartOwner = (
    signal: AbortSignal,
    active: () => boolean,
    category: Parameters<NonNullable<typeof heartReader>>[3],
  ) => heartReader && owner(signal, active, heartReader, category);
  const comparisonOwner = (
    signal: AbortSignal,
    active: () => boolean,
    kind: OverviewComparisonKind,
  ) =>
    comparisonReader &&
    owner(signal, active, comparisonReader, overviewComparisonMetrics[kind]);
  return {
    ...overviewHeartRateSources(heartOwner),
    ...(typeof durationReader === 'function'
      ? {
          async readOverviewWorkoutDurationSource(
            signal: AbortSignal,
            active: () => boolean,
          ) {
            const admitted = owner(signal, active, durationReader);
            return (
              admitted &&
              prepareOverviewWorkoutDurationFact({
                ...admitted,
                asOf: new Date(),
              })
            );
          },
          async restoreOverviewWorkoutDurationSource(
            receipt: unknown,
            signal: AbortSignal,
          ) {
            const admitted = owner(signal, () => true, durationReader);
            return (
              admitted && restoreOverviewWorkoutDurationFact(receipt, admitted)
            );
          },
        }
      : {}),
    ...(typeof sleepReader === 'function'
      ? {
          async readOverviewSleepEpisodeSource(
            signal: AbortSignal,
            active: () => boolean,
          ) {
            const admitted = owner(signal, active, sleepReader);
            return (
              admitted &&
              prepareOverviewSleepEpisodeFact({ ...admitted, asOf: new Date() })
            );
          },
          async restoreOverviewSleepEpisodeSource(
            receipt: unknown,
            signal: AbortSignal,
          ) {
            const admitted = owner(signal, () => true, sleepReader);
            return (
              admitted && restoreOverviewSleepEpisodeFact(receipt, admitted)
            );
          },
        }
      : {}),
    ...(typeof bodyMassReader === 'function'
      ? {
          async readOverviewBodyMassSource(
            signal: AbortSignal,
            active: () => boolean,
          ) {
            const admitted = owner(signal, active, bodyMassReader);
            return (
              admitted &&
              prepareOverviewBodyMassFact({ ...admitted, asOf: new Date() })
            );
          },
          async restoreOverviewBodyMassSource(
            receipt: unknown,
            signal: AbortSignal,
          ) {
            const admitted = owner(signal, () => true, bodyMassReader);
            return admitted && restoreOverviewBodyMassFact(receipt, admitted);
          },
        }
      : {}),
    ...(typeof comparisonReader === 'function'
      ? {
          async readOverviewStepChangeSource(
            signal: AbortSignal,
            active: () => boolean,
            kind: OverviewComparisonKind = 'overview_steps_comparison',
            approvedAsOf?: Date,
          ) {
            if (kind === overviewHeartRateComparisonView && !approvedAsOf)
              return;
            const admitted = comparisonOwner(signal, active, kind);
            return (
              admitted &&
              prepareOverviewStepChangeFact({
                ...admitted,
                asOf: approvedAsOf ?? new Date(),
                kind,
              })
            );
          },
          async restoreOverviewStepChangeSource(
            receipt: unknown,
            signal: AbortSignal,
          ) {
            const decoded = decodeOverviewStepChangeReceipt(receipt);
            // Typed comparison receipts cannot become a fresh conversation grant.
            if (!decoded || decoded.kind === overviewHeartRateComparisonView)
              return;
            const { kind } = decoded;
            const admitted = comparisonOwner(signal, () => true, kind);
            return (
              admitted &&
              restoreOverviewStepChangeFact(decoded, { ...admitted, kind })
            );
          },
        }
      : {}),
    async readOverviewStepSource(signal: AbortSignal, active: () => boolean) {
      const admitted = owner(signal, active, reader);
      return (
        admitted && prepareOverviewStepFact({ ...admitted, asOf: new Date() })
      );
    },
    async restoreOverviewStepSource(receipt: unknown, signal: AbortSignal) {
      const admitted = owner(signal, () => true, reader);
      return admitted && restoreOverviewStepFact(receipt, admitted);
    },
  };
}
