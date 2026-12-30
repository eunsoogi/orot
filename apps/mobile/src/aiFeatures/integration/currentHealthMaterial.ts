import type { RecoveredPeriodObserver } from './coldObservationPolicy';
import { stableJson } from './evidenceUtils';
import { isEarlierMaterialForm } from './materialValues';
import { readableHealthMaterial } from './readableHealthMaterial';
import { healthMaterialMeaning } from '../../healthEvidence/healthContext/materialMeaning';

const prefix = 'health_context: ';

/** A request that holds health material from an earlier app version starts again.
 * Otherwise a later read of the same run would add a second form of it. */
export const requireCurrentHealthMaterial: RecoveredPeriodObserver = (
  { content },
  document,
) => {
  if (!document || !content.startsWith(prefix)) return;
  const { scope, report } = document;
  const saved = JSON.parse(content.slice(prefix.length)) as Record<
    string,
    unknown
  >;
  // A link to a saved period names only its dates and has no material.
  if (!Object.hasOwn(saved, 'calendarDays')) return;
  if (isEarlierMaterialForm(content))
    throw new Error('The saved health material has an earlier form.');
  const { statisticSemantics: meaning } = readableHealthMaterial({
    statisticSemantics: healthMaterialMeaning(scope.topic, report),
  });
  if (
    stableJson(saved.statisticSemantics ?? null) !== stableJson(meaning ?? null)
  )
    throw new Error('The saved health material has an earlier form.');
};
