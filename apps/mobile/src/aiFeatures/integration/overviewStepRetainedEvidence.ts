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
  return dailyLocator(value) || comparisonLocator(value) || bodyLocator(value);
}

export function validOverviewStepSource(source: SavedRecordSummarySource) {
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
