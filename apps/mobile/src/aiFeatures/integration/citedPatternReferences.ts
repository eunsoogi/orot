import type { EvidenceReference } from '@orot/agent-runtime';
import {
  MAX_INDIVIDUAL_HEALTH_PATTERN_REFERENCES,
  MAX_SELECTED_HEALTH_PATTERN_REFERENCES,
} from '../../healthEvidence/healthContext/healthPatternEligibility';
import type { HealthPatternPair } from '../../healthEvidence/healthContext/healthPatternPairing';
import { stableJson } from './evidenceUtils';
import { referenceOnly } from './selectedHealthPatternTypes';

const distinct = (references: readonly EvidenceReference[]) => [
  ...new Map(
    references
      .map(referenceOnly)
      .map(reference => [stableJson(reference), reference]),
  ).values(),
];

/** The sources of a result, covering every counted day. Each record is cited
 * on its own while that fits. Above that, a day with several records of one
 * kind is cited once and that source opens all of them. */
export function citedPatternReferences(
  pairs: readonly HealthPatternPair[],
): readonly EvidenceReference[] | undefined {
  const sides = pairs.flatMap(pair => [
    { records: pair.exposureReferences, day: pair.exposureDayReference },
    { records: pair.outcomeReferences, day: pair.outcomeDayReference },
  ]);
  const individual = distinct(sides.flatMap(side => side.records));
  if (individual.length <= MAX_INDIVIDUAL_HEALTH_PATTERN_REFERENCES)
    return individual;
  // A comparison of one series lists the same day on both sides. Its records
  // are the same array, so the day is registered and cited once.
  const days = new Map<
    readonly EvidenceReference[],
    EvidenceReference | undefined
  >();
  for (const { records, day } of sides)
    if (!days.has(records))
      days.set(records, records.length === 1 ? records[0] : day?.());
  const grouped: EvidenceReference[] = [];
  for (const reference of days.values()) {
    if (!reference) return;
    grouped.push(reference);
  }
  const references = distinct(grouped);
  return references.length <= MAX_SELECTED_HEALTH_PATTERN_REFERENCES
    ? references
    : undefined;
}
