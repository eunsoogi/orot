import { act, renderHook } from '@testing-library/react-native';
import {
  HEALTH_PATTERN_CATALOG,
  type HealthPatternPlan,
} from '../../../healthEvidence/healthContext/healthPatternCatalog';
import type { HealthPatternRecommendationSummary } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import type { HealthPatternRecommendationRequest } from '../healthPatternRecommendations';
import { useHealthPatternRecommendations } from '../useHealthPatternRecommendations';

const catalog = HEALTH_PATTERN_CATALOG[0]!;
const summary: HealthPatternRecommendationSummary = {
  status: 'ready',
  window: {
    fromInclusive: '2026-01-01T00:00:00.000Z',
    toExclusive: '2026-02-01T00:00:00.000Z',
    timeZone: 'UTC',
  },
  availability: [
    {
      planId: catalog.id,
      comparablePairs: 8,
      selectedReferenceCount: 16,
      lowerCount: 4,
      upperCount: 4,
      coverage: 'comparable',
    },
  ],
};
const available = HEALTH_PATTERN_CATALOG[1]!;

test('retains the instant local catalog but never publishes an old route completion', async () => {
  let oldCurrent = true;
  const oldOwner = () => oldCurrent;
  const newOwner = () => true;
  let first: ((plans: readonly HealthPatternPlan[]) => void) | undefined;
  let firstSignal: AbortSignal | undefined;
  const recommend = jest.fn(
    async (input: HealthPatternRecommendationRequest) => {
      if (!firstSignal) {
        firstSignal = input.signal;
        return new Promise<readonly HealthPatternPlan[]>(resolve => {
          first = resolve;
        });
      }
      return [catalog];
    },
  );
  const view = await renderHook(
    ({ owner }: { owner: () => boolean }) =>
      useHealthPatternRecommendations({ summary, isCurrent: owner, recommend }),
    { initialProps: { owner: oldOwner } },
  );
  expect(view.result.current).toEqual([catalog]);
  expect(recommend).toHaveBeenCalledTimes(1);
  oldCurrent = false;
  await view.rerender({ owner: newOwner });
  expect(firstSignal?.aborted).toBe(true);
  await act(async () => first?.([available]));
  expect(view.result.current).toEqual([catalog]);
  await view.rerender({ owner: newOwner });
  expect(recommend).toHaveBeenCalledTimes(2);
});
