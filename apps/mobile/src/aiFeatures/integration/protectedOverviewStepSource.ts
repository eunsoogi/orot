import {
  prepareOverviewWorkoutDurationFact,
  restoreOverviewWorkoutDurationFact,
} from './overviewWorkoutDurationFact';
import {
  prepareOverviewHeartRateFact,
  restoreOverviewHeartRateFact,
} from './overviewHeartRateFact';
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
  function owner<T>(
    signal: AbortSignal,
    active: () => boolean,
    projection: (
      asOf: Date,
      signal: AbortSignal,
      publish: (value: T) => void,
    ) => ReturnType<typeof reader>,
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
        const status = await projection(asOf, demand, result => {
          prepared = result;
        });
        return status === 'published' &&
          !demand.aborted &&
          (await protectedDataAvailable())
          ? prepared
          : undefined;
      },
    };
  }
  return {
    ...(typeof heartReader === 'function'
      ? {
          async readOverviewHeartRateSource(
            signal: AbortSignal,
            active: () => boolean,
          ) {
            const admitted = owner(signal, active, heartReader);
            return (
              admitted &&
              prepareOverviewHeartRateFact({ ...admitted, asOf: new Date() })
            );
          },
          async restoreOverviewHeartRateSource(
            receipt: unknown,
            signal: AbortSignal,
          ) {
            const admitted = owner(signal, () => true, heartReader);
            return admitted && restoreOverviewHeartRateFact(receipt, admitted);
          },
        }
      : {}),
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
          ) {
            const admitted = owner(
              signal,
              active,
              (asOf, demand, publish: Parameters<typeof comparisonReader>[2]) =>
                comparisonReader(
                  asOf,
                  demand,
                  publish,
                  kind === 'overview_steps_comparison' ? 'steps' : 'bodyMass',
                ),
            );
            return (
              admitted &&
              prepareOverviewStepChangeFact({
                ...admitted,
                asOf: new Date(),
                kind,
              })
            );
          },
          async restoreOverviewStepChangeSource(
            receipt: unknown,
            signal: AbortSignal,
          ) {
            const decoded = decodeOverviewStepChangeReceipt(receipt);
            if (!decoded) return;
            const { kind } = decoded;
            const admitted = owner(
              signal,
              () => true,
              (asOf, demand, publish: Parameters<typeof comparisonReader>[2]) =>
                comparisonReader(
                  asOf,
                  demand,
                  publish,
                  kind === 'overview_steps_comparison' ? 'steps' : 'bodyMass',
                ),
            );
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
