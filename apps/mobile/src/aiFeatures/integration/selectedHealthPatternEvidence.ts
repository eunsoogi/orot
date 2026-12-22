import { MAX_SELECTED_HEALTH_PATTERN_REFERENCES } from '../../healthEvidence/healthContext/healthPatternEligibility';
import { compareHealthPattern } from '../../healthEvidence/healthContext/healthPatternComparison';
import type { HealthPatternSeries } from '../../healthEvidence/healthContext/healthPatternPairing';
import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';
import {
  referenceOnly,
  type Question,
  type Window,
} from './selectedHealthPatternTypes';

/** The selected source projection must own both series and every visible reference. */
export function selectedPatternComparisonEvidence(
  plan: Question['plan'],
  scope: HealthPatternSeries['scope'],
  {
    registry,
    exposure,
    outcome,
  }: {
    registry: LocalEvidenceReferenceRegistry;
    exposure: HealthPatternSeries;
    outcome: HealthPatternSeries;
  },
) {
  if (exposure.scope !== scope || outcome.scope !== scope) return undefined;
  const result = compareHealthPattern(plan, exposure, outcome);
  if (!('planId' in result)) return undefined;
  const pairs =
    result.status === 'observed'
      ? result.observed.pairs
      : [...result.lower.pairs, ...result.upper.pairs];
  const all = pairs.flatMap(row =>
    [...row.exposureReferences, ...row.outcomeReferences].map(referenceOnly),
  );
  const references = [
    ...new Map(
      all.map(reference => [stableJson(reference), reference]),
    ).values(),
  ];
  if (
    !references.length ||
    (result.status === 'observed' && references.length < pairs.length) ||
    references.length > MAX_SELECTED_HEALTH_PATTERN_REFERENCES ||
    !references.every(ref => registry.resolve(ref))
  )
    return undefined;
  return { result, references };
}

export function validSelectedPatternWindow(window: Window): boolean {
  try {
    const { from, to } = validateHealthContextWindow(window);
    if (
      to - from > 57 * 86_400_000 ||
      window.doseHistory ||
      window.typedHeartRateCategory
    )
      return false;
  } catch {
    return false;
  }
  return true;
}
