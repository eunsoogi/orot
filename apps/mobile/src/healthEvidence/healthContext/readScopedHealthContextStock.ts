import { readInitialSettledScope } from './readInitialSettledScope';
import {
  readStockAttempt,
  type StockOwner,
} from './readScopedHealthContextAttempt';
import type { HealthContextTopicReader } from './topicReader';
import type { HealthContextTrace } from './trace';
import type { HealthContextWindow, HealthContextTopic } from './types';
import type { OwnedScopedEvidenceWitness } from './scopedEvidenceWitnessAdmission';

/** Preserve the original issued witness when later reproof borrows this reader. */
export function readScopedHealthContextStock(
  input: StockOwner,
  window: HealthContextWindow,
  topics: readonly HealthContextTopic[],
  callerSignal?: AbortSignal,
  trace?: HealthContextTrace,
  moving?: Parameters<HealthContextTopicReader>[4],
  reuse?: OwnedScopedEvidenceWitness,
) {
  const signal =
    callerSignal ?? input.run?.signal ?? new AbortController().signal;
  const attempt = () =>
    readStockAttempt(input, window, topics, signal, trace, moving, reuse);
  return !input.run || reuse
    ? attempt()
    : readInitialSettledScope(
        input.database,
        input.run,
        input.current,
        signal,
        attempt,
      );
}
