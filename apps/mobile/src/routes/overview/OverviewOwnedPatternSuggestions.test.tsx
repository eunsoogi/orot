import { act, renderHook, waitFor } from '@testing-library/react-native';
import { HEALTH_PATTERN_CATALOG } from '../../healthEvidence/healthContext/healthPatternCatalog';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import { useOverviewOwnedPatternSuggestions } from './useOverviewOwnedPatternSuggestions';

const plan = HEALTH_PATTERN_CATALOG[0]!;
const window = {
  fromInclusive: '2026-01-01T00:00:00.000Z',
  toExclusive: '2026-02-01T00:00:00.000Z',
  timeZone: 'UTC',
};

test('a retained route cannot prepare, and batched cover and reveal retire its exact prior operation', async () => {
  let active = false;
  const watchers = new Set<() => void>();
  const actionsCurrent = () => active;
  const subscribe = (listener: () => void) => {
    watchers.add(listener);
    return () => {
      watchers.delete(listener);
    };
  };
  const change = (next: boolean) => {
    active = next;
    for (const listener of watchers) listener();
  };
  const readCommittedHealthPatternSummary: NonNullable<
    AiFeatureServices['readCommittedHealthPatternSummary']
  > = jest.fn(async ({ window: requestWindow }) => ({
    status: 'ready' as const,
    window: requestWindow,
    availability: [
      {
        planId: plan.id,
        comparablePairs: 8,
        lowerCount: 4,
        upperCount: 4,
        coverage: 'comparable' as const,
      },
    ],
  }));
  type Request = Parameters<
    NonNullable<AiFeatureServices['recommendHealthPatterns']>
  >[0];
  const requests: Request[] = [];
  const recommendHealthPatterns = jest.fn(async (request: Request) => {
    requests.push(request);
    return [];
  });
  await renderHook(() =>
    useOverviewOwnedPatternSuggestions({
      services: { readCommittedHealthPatternSummary, recommendHealthPatterns },
      window,
      actionsCurrent,
      subscribe,
    }),
  );
  expect(readCommittedHealthPatternSummary).not.toHaveBeenCalled();
  await act(async () => change(true));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]?.summary).toMatchObject({ window });
  await act(async () => {
    change(false);
    change(true);
    expect(requests[0]?.isCurrent()).toBe(false);
  });
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[0]?.signal.aborted).toBe(true);
  expect(requests[1]?.isCurrent()).toBe(true);
});
