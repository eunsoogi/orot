import type { EvidenceReference } from '@orot/agent-runtime';
import { workInTurns } from '../workInTurns';
import { HEALTH_PATTERN_METRICS } from './healthPatternCatalog';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from './healthPatternPairing';
import type {
  SelectedEpisode,
  SleepOperand,
} from './selectedPatternSleepOperand';

/** Bind exact member references to the same scope and registry as the paired
 * outcome. An incomplete or foreign reference collection cannot supply data. */
export async function projectSelectedPatternSleepOperand(
  operand: SleepOperand,
  scope: HealthPatternSeries['scope'],
  referencesByRecordId: ReadonlyMap<string, EvidenceReference>,
  current: () => boolean,
  exactEpisodeReference?: (
    episode: SelectedEpisode,
  ) => EvidenceReference | undefined,
  dayReference?: (episode: SelectedEpisode) => EvidenceReference | undefined,
): Promise<HealthPatternSeries | undefined> {
  if (operand.scope !== scope) return;
  const { metric, sourceKey } = operand;
  const observations: HealthPatternSeries['observations'][number][] = [];
  const complete = await workInTurns(
    operand.episodes,
    current,
    episode => {
      const references = episode.members.flatMap(member => {
        const reference = referencesByRecordId.get(member.id);
        return reference ? [reference] : [];
      });
      if (episode.members.length !== references.length) return false;
      const grouped = exactEpisodeReference?.(episode);
      if (exactEpisodeReference && !grouped) return false;
      observations.push({
        from: episode.from,
        through: episode.through,
        count: references.length,
        sourceKey,
        ...(episode.seconds === undefined ? {} : { value: episode.seconds }),
        ...(episode.nightOf ? { nightOf: episode.nightOf } : {}),
        references: grouped ? [grouped] : references,
        ...(dayReference && references.length > 1
          ? { dayReference: () => dayReference(episode) }
          : {}),
      });
    },
    episode => episode.members.length,
  );
  if (!complete) return;
  return {
    scope,
    metric,
    sourceKey,
    projection: HEALTH_PATTERN_PROJECTION[metric],
    unit: HEALTH_PATTERN_METRICS[metric].unit,
    observations,
  };
}
