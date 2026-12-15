import {
  overviewWorkoutHeartRateReceipt,
  validOverviewWorkoutHeartRateSource,
} from './overviewWorkoutHeartRateEvidence';
import {
  overviewHeartRateLocator as heartLocator,
  restoreOverviewHeartRateEvidence as restoreHeart,
  validOverviewHeartRateSource as validHeart,
} from './overviewHeartRateEvidence';
import {
  overviewWorkoutDurationLocator as durationLocator,
  restoreOverviewWorkoutDurationEvidence as restoreDuration,
  validOverviewWorkoutDurationSource as validDuration,
} from './overviewWorkoutDurationEvidence';
import {
  overviewSleepEpisodeLocator as sleepLocator,
  restoreOverviewSleepEpisodeEvidence as restoreSleep,
  validOverviewSleepEpisodeSource as validSleep,
} from './overviewSleepEpisodeEvidence';
import {
  overviewBodyMassLocator as bodyLocator,
  restoreOverviewBodyMassEvidence as restoreBody,
  validOverviewBodyMassSource as validBody,
} from './overviewBodyMassEvidence';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureLocalData } from './localData';
import {
  overviewStepLocator as dailyLocator,
  restoreOverviewStepEvidence as restoreDaily,
  validOverviewStepSource as validDaily,
} from './overviewStepEvidence';
import {
  overviewStepChangeLocator as comparisonLocator,
  restoreOverviewStepChangeEvidence as restoreComparison,
  validOverviewStepChangeSource as validComparison,
} from './overviewStepChangeEvidence';

/** Keep separate receipts and owners; these dispatch helpers do not provide a
 * generic record fallback for either exact selected Steps source. */
export function overviewStepLocator(value: unknown) {
  return (
    dailyLocator(value) ||
    comparisonLocator(value) ||
    bodyLocator(value) ||
    sleepLocator(value) ||
    durationLocator(value) ||
    heartLocator(value) ||
    !!overviewWorkoutHeartRateReceipt(value)
  );
}

export function validOverviewStepSource(source: SavedRecordSummarySource) {
  if (overviewWorkoutHeartRateReceipt(source.reference.locator))
    return validOverviewWorkoutHeartRateSource(source);
  if (heartLocator(source.reference.locator)) return validHeart(source);
  if (durationLocator(source.reference.locator)) return validDuration(source);
  if (sleepLocator(source.reference.locator)) return validSleep(source);
  if (bodyLocator(source.reference.locator)) return validBody(source);
  return comparisonLocator(source.reference.locator)
    ? validComparison(source)
    : validDaily(source);
}

export function restoreOverviewStepEvidence(
  source: SavedRecordSummarySource,
  registry: LocalEvidenceReferenceRegistry,
  data: AiFeatureLocalData,
  signal: AbortSignal,
) {
  // An archived workout receipt cannot authorize another native measurement read.
  if (overviewWorkoutHeartRateReceipt(source.reference.locator))
    return Promise.resolve(undefined);
  if (heartLocator(source.reference.locator))
    return restoreHeart(
      source,
      registry,
      data.restoreOverviewHeartRateSource,
      signal,
    );
  if (durationLocator(source.reference.locator))
    return restoreDuration(
      source,
      registry,
      data.restoreOverviewWorkoutDurationSource,
      signal,
    );
  if (sleepLocator(source.reference.locator))
    return restoreSleep(
      source,
      registry,
      data.restoreOverviewSleepEpisodeSource,
      signal,
    );
  if (bodyLocator(source.reference.locator))
    return restoreBody(
      source,
      registry,
      data.restoreOverviewBodyMassSource,
      signal,
    );
  return comparisonLocator(source.reference.locator)
    ? restoreComparison(
        source,
        registry,
        data.restoreOverviewStepChangeSource,
        signal,
      )
    : restoreDaily(source, registry, data.restoreOverviewStepSource, signal);
}
