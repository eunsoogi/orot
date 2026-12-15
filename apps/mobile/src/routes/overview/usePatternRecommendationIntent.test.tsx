import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import { useOverviewOwnedPatternSuggestions } from './useOverviewOwnedPatternSuggestions';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { HealthPatternReadOwner } from './healthPatternScreenTypes';
import { usePatternRecommendationIntent } from './usePatternRecommendationIntent';

it('opens a period without invoking the provider or reviving earlier consent to recommend', async () => {
  const owner = {} as HealthPatternReadOwner;
  const active = () => true;
  const setPeriod = jest.fn();
  const hook = await renderHook(
    ({ weeks }: { weeks: 2 | 4 | 8 }) =>
      usePatternRecommendationIntent({
        owned: owner,
        active,
        weeks,
        setPeriod,
      }),
    { initialProps: { weeks: 4 } },
  );
  expect(hook.result.current.requested).toBe(false);
  await act(async () => hook.result.current.setWeeks(2));
  expect(setPeriod).toHaveBeenCalledWith(2);
  await hook.rerender({ weeks: 2 });
  expect(hook.result.current.requested).toBe(false);
  await act(async () => hook.result.current.requestOtherQuestions());
  expect(hook.result.current.requested).toBe(true);
  await act(async () => hook.result.current.setWeeks(8));
  await hook.rerender({ weeks: 8 });
  expect(hook.result.current.requested).toBe(false);
  await act(async () => hook.result.current.setWeeks(2));
  await hook.rerender({ weeks: 2 });
  expect(hook.result.current.requested).toBe(false);
});

it('reads committed local summary on each visible period and retires a held explicit recommendation on cover', async () => {
  const original = {} as HealthPatternReadOwner;
  const replacement = {} as HealthPatternReadOwner;
  const windows: Record<2 | 4 | 8, HealthContextWindow> = {
    2: {
      fromInclusive: '2035-01-15T00:00:00Z',
      toExclusive: '2035-01-29T00:00:00Z',
      timeZone: 'UTC',
    },
    4: {
      fromInclusive: '2035-01-01T00:00:00Z',
      toExclusive: '2035-01-29T00:00:00Z',
      timeZone: 'UTC',
    },
    8: {
      fromInclusive: '2034-12-04T00:00:00Z',
      toExclusive: '2035-01-29T00:00:00Z',
      timeZone: 'UTC',
    },
  };
  let active = true;
  const listeners = new Set<() => void>();
  const isCurrent = () => active;
  const subscribe = (notify: () => void) => {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  };
  const reveal = (value: boolean) => {
    active = value;
    listeners.forEach(listener => listener());
  };
  const readCommittedHealthPatternSummary = jest.fn(
    async ({
      window,
    }: Parameters<
      NonNullable<AiFeatureServices['readCommittedHealthPatternSummary']>
    >[0]) => ({ status: 'ready' as const, window, availability: [] }),
  );
  type Recommend = NonNullable<AiFeatureServices['recommendHealthPatterns']>;
  let finish: (() => void) | undefined;
  const recommendHealthPatterns = jest.fn(
    async (_request: Parameters<Recommend>[0]): ReturnType<Recommend> =>
      new Promise(resolve => {
        finish = () => resolve([]);
      }),
  );
  const setPeriod = jest.fn();
  const hook = await renderHook(
    ({ weeks, owner }: { weeks: 2 | 4 | 8; owner: HealthPatternReadOwner }) => {
      const intent = usePatternRecommendationIntent({
        owned: owner,
        active: isCurrent,
        weeks,
        setPeriod,
      });
      const plans = useOverviewOwnedPatternSuggestions({
        services: {
          readCommittedHealthPatternSummary,
          ...(intent.requested ? { recommendHealthPatterns } : {}),
        },
        window: windows[weeks],
        actionsCurrent: isCurrent,
        subscribe,
      });
      return { intent, plans };
    },
    { initialProps: { weeks: 4, owner: original } },
  );
  await waitFor(() =>
    expect(readCommittedHealthPatternSummary).toHaveBeenCalledTimes(1),
  );
  expect(recommendHealthPatterns).not.toHaveBeenCalled();

  await act(async () => hook.result.current.intent.setWeeks(2));
  await hook.rerender({ weeks: 2, owner: original });
  await waitFor(() =>
    expect(readCommittedHealthPatternSummary).toHaveBeenCalledTimes(2),
  );
  expect(recommendHealthPatterns).not.toHaveBeenCalled();

  await act(async () => hook.result.current.intent.requestOtherQuestions());
  await waitFor(() => expect(recommendHealthPatterns).toHaveBeenCalledTimes(1));
  const [request] = recommendHealthPatterns.mock.calls[0]!;
  expect(request.summary).toMatchObject({ window: windows[2] });
  await act(async () => reveal(false));
  expect(request.isCurrent()).toBe(false);
  expect(request.signal.aborted).toBe(true);
  await act(async () => finish?.());
  await hook.rerender({ weeks: 2, owner: replacement });
  await act(async () => reveal(true));
  await waitFor(() =>
    expect(readCommittedHealthPatternSummary).toHaveBeenCalledTimes(3),
  );
  expect(recommendHealthPatterns).toHaveBeenCalledTimes(1);
});
