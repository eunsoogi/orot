import { NativeModules } from 'react-native';

type Route = 'overview' | 'records' | 'shared';
type Stage =
  | 'route'
  | 'protection'
  | 'database'
  | 'epoch'
  | 'cohort'
  | 'reproof'
  | 'bridge'
  | 'decode'
  | 'finalproof'
  | 'settlement';
export type WorkoutDecodeRejection =
  | 'cancelled'
  | 'native_unavailable'
  | 'payload_invalid'
  | 'cohort_mismatch'
  | 'window_mismatch'
  | 'statistics_invalid'
  | 'timestamps_invalid'
  | 'membership_invalid';
export type WorkoutReadCause =
  | 'initial'
  | 'appForegroundUnowned'
  | 'navigationFocus'
  | 'sourceOwnerInvalid'
  | 'ownerRecheck'
  | 'sourceCommit'
  | 'protectedRestored'
  | 'periodBoundary'
  | 'interruptedRetry'
  | 'selectionChanged';
type Outcome =
  | WorkoutDecodeRejection
  | 'available'
  | 'unavailable'
  | 'started'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'missing'
  | 'empty';

type Sink = {
  enabled?: boolean;
  report(feature: string, stage: string, outcome: string): void;
};

/** Exercise the real app route without exporting owner identities, values, time windows,
 * or native errors. Native independently validates this closed vocabulary. */
export function workoutReadDiagnostics(route: Route) {
  function optInSink() {
    try {
      const sink = NativeModules.OrotProviderDiagnostics as Sink | undefined;
      return sink?.enabled === true ? sink : undefined;
    } catch {
      return undefined;
    }
  }
  const emit = (
    stage: Stage | 'cause',
    outcome: Outcome | WorkoutReadCause,
  ) => {
    try {
      optInSink()?.report('workout_period', route + '_' + stage, outcome);
    } catch {
      // An opt-in observation never changes admission, read, or publication.
    }
  };
  const report = (stage: Stage, outcome: Outcome) => emit(stage, outcome);
  return {
    report,
    /** One code-owned branch label only after this route admits a read. */
    started(cause: WorkoutReadCause) {
      if (route !== 'shared') emit('cause', cause);
    },
    settlement<
      T extends { status: 'available' | 'unavailable' | 'emptyVisible' },
    >(state: T, observed = true): T {
      if (observed)
        report(
          'settlement',
          state.status === 'emptyVisible' ? 'empty' : state.status,
        );
      return state;
    },
    observe<T>(
      stage: Stage,
      attempt: () => Promise<T>,
      current = () => true,
    ): Promise<T> {
      if (!optInSink()) return attempt();
      report(stage, 'started');
      const finish = (result: T | undefined) => {
        try {
          report(
            stage,
            !current()
              ? 'cancelled'
              : result == null || result === false
                ? 'failed'
                : 'completed',
          );
        } catch {
          // Even failure of an optional classification has no effect.
        }
      };
      try {
        return attempt().then(
          result => {
            finish(result);
            return result;
          },
          (error: unknown) => {
            finish(undefined);
            throw error;
          },
        );
      } catch (error) {
        finish(undefined);
        throw error;
      }
    },
  };
}
