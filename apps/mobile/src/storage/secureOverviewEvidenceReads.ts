import type { SqlExecutor } from '@orot/storage';
import { readSelectedOverviewWorkoutDurationEvidence } from '../routes/overview/selectedOverviewWorkoutDurationEvidence';
import { readSelectedOverviewBodyMass } from '../routes/overview/selectedOverviewBodyMass';
import { readSelectedOverviewStepChange } from '../routes/overview/selectedOverviewStepChange';
import { readSelectedOverviewStepEvidence } from '../routes/overview/selectedOverviewStepEvidence';
import { readSelectedOverviewHeartRate } from '../routes/overview/selectedOverviewHeartRate';
import { readSelectedOverviewSleepEpisode } from '../routes/overview/selectedOverviewSleepEpisode';
import type { RunSecureOverviewChart } from './secureOverviewSelectedChartRead';

/** The Overview reads that a Conversation answer cites. `answer` is the signal
 * of its turn, which lends all of them one connection (overviewAnswerReads.ts). */
export function createSecureOverviewEvidenceReads(run: RunSecureOverviewChart) {
  const evidence =
    <T, Kind = never>(
      read: (
        tx: SqlExecutor,
        now: Date,
        signal: AbortSignal,
        kind?: Kind,
      ) => Promise<T>,
    ) =>
    (
      now: Date,
      signal: AbortSignal,
      publish: (value: T) => void,
      kind?: Kind,
      answer?: AbortSignal,
    ) =>
      run(
        tx => read(tx, now, signal, kind),
        signal,
        publish,
        false,
        undefined,
        undefined,
        false,
        { answer },
      );
  return {
    readSteps: evidence(readSelectedOverviewStepEvidence),
    readStepChange: evidence(readSelectedOverviewStepChange),
    readBodyMass: evidence(readSelectedOverviewBodyMass),
    readWorkoutDuration: evidence(readSelectedOverviewWorkoutDurationEvidence),
    readHeartRate: evidence(readSelectedOverviewHeartRate),
    readSleepEpisode: evidence(readSelectedOverviewSleepEpisode),
  };
}
