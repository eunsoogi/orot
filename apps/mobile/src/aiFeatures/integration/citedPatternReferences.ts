import type { EvidenceReference } from '@orot/agent-runtime';
import {
  MAX_INDIVIDUAL_HEALTH_PATTERN_REFERENCES,
  MAX_SELECTED_HEALTH_PATTERN_REFERENCES,
} from '../../healthEvidence/healthContext/healthPatternEligibility';
import type { HealthPatternPair } from '../../healthEvidence/healthContext/healthPatternPairing';
import { workInTurns } from '../../healthEvidence/workInTurns';
import { stableJson } from './evidenceUtils';
import { referenceOnly } from './selectedHealthPatternTypes';

/** The distinct sources, or undefined as soon as there are more than fit. */
function distinct(references: Iterable<EvidenceReference>, limit: number) {
  const found = new Map<string, EvidenceReference>();
  for (const item of references) {
    const reference = referenceOnly(item);
    found.set(stableJson(reference), reference);
    if (found.size > limit) return;
  }
  return [...found.values()];
}

/** The sources of a result, covering every counted day. Each record is cited
 * on its own while that fits. Above that, a day with several records of one
 * kind is cited once and that source opens all of them. */
export async function citedPatternReferences(
  pairs: readonly HealthPatternPair[],
  current: () => boolean,
): Promise<readonly EvidenceReference[] | undefined> {
  const sides = pairs.flatMap(pair => [
    { records: pair.exposureReferences, day: pair.exposureDayReference },
    { records: pair.outcomeReferences, day: pair.outcomeDayReference },
  ]);
  const individual = distinct(
    sides.flatMap(side => side.records),
    MAX_INDIVIDUAL_HEALTH_PATTERN_REFERENCES,
  );
  if (individual) return individual;
  // A comparison of one series lists the same day on both sides. Its records
  // are the same array, so the day is registered and cited once.
  const days = new Map(sides.map(side => [side.records, side.day]));
  const grouped: EvidenceReference[] = [];
  const complete = await workInTurns(
    days,
    current,
    ([records, day]) => {
      const reference = records.length === 1 ? records[0] : day?.();
      if (!reference) return false;
      grouped.push(reference);
    },
    ([records]) => records.length,
  );
  if (!complete) return;
  return distinct(grouped, MAX_SELECTED_HEALTH_PATTERN_REFERENCES);
}
