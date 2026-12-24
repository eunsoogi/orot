import { compareHealthPattern } from '../../healthEvidence/healthContext/healthPatternComparison';
import type { HealthPatternSeries } from '../../healthEvidence/healthContext/healthPatternPairing';
import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';
import { citedPatternReferences } from './citedPatternReferences';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { Question, Window } from './selectedHealthPatternTypes';

/** The selected source projection must own both series and every visible reference. */
export async function selectedPatternComparisonEvidence(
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
  current: () => boolean,
) {
  if (exposure.scope !== scope || outcome.scope !== scope) return undefined;
  const result = compareHealthPattern(plan, exposure, outcome);
  if (!('planId' in result)) return undefined;
  const pairs =
    result.status === 'observed'
      ? result.observed.pairs
      : [...result.lower.pairs, ...result.upper.pairs];
  const references = await citedPatternReferences(pairs, current);
  if (
    !references?.length ||
    (result.status === 'observed' && references.length < pairs.length) ||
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
