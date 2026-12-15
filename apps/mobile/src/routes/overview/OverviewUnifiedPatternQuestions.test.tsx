import { useLayoutEffect, useMemo, useRef } from 'react';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { useHealthPatternRecommendations } from '../../aiFeatures/integration/useHealthPatternRecommendations';
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import { usePatternRecommendationIntent } from './usePatternRecommendationIntent';
import { OverviewHealthPatternContent } from './OverviewHealthPatternContent';
import type {
  HealthPatternReadOwner,
  HealthPatternScreenOwner,
} from './healthPatternScreenTypes';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  HEALTH_PATTERN_CATALOG,
  healthPatternPlanFor,
} from '../../healthEvidence/healthContext/healthPatternCatalog';

test('other questions join the mounted catalog and the selected retained result stays on return', async () => {
  const prior = {
    status: 'ready' as const,
    period: '합성 비교 기간',
    statement: '합성 결과',
    comparison: '합성 비교',
    rule: '합성 기준',
    references: [],
  };
  const novel = healthPatternPlanFor(
    'first-recorded-meal-clock',
    'steps',
    'same_civil_day',
    'earlier_vs_later_observed',
  )!;
  const initial = (
    ['steps', 'workout-sessions', 'systolic-pressure'] as const
  ).map(outcome =>
    HEALTH_PATTERN_CATALOG.find(
      plan =>
        plan.exposure === 'asleep-duration' &&
        plan.outcome === outcome &&
        plan.alignment === 'following_civil_day',
    )!,
  );
  const all = [...initial, novel];
  const summary = {
    status: 'ready' as const,
    window: {
      fromInclusive: '2026-01-01T00:00:00.000Z',
      toExclusive: '2026-02-01T00:00:00.000Z',
      timeZone: 'UTC',
    },
    availability: all.map((plan, index) => ({
      planId: plan.id,
      comparablePairs: 16 + index * 2,
      selectedReferenceCount: 32 + index * 4,
      lowerCount: 8 + index,
      upperCount: 8 + index,
      coverage: 'comparable' as const,
    })),
  };
  // Synthetic recommender returns the same bounded merged contract as the service.
  const recommend = jest.fn(async () => [...initial].reverse().concat(novel));
  let visible = true;
  const listeners = new Set<() => void>();
  const launchSelected = jest.fn(async (question: { question: string }) => ({
    ...prior,
    question: question.question,
  }));
  const active = () => visible;
  const alive = () => true;
  const readOwner = {} as HealthPatternReadOwner;
  function Mounted() {
    const intent = usePatternRecommendationIntent({
      owned: readOwner,
      active,
      weeks: 4,
      setPeriod: () => {},
    });
    const plans = useHealthPatternRecommendations({
      summary,
      isCurrent: alive,
      recommend: intent.requested ? recommend : undefined,
    });
    const options = useMemo(
      () => [
        {
          weeks: 4 as const,
          questions: plans.map(plan => ({
            plan,
            question: healthPatternQuestion(plan),
          })),
        },
      ],
      [plans],
    );
    const windows = useRef(options);
    useLayoutEffect(() => {
      windows.current = options;
      for (const listener of listeners) listener();
    }, [options]);
    const owner = useMemo(
      (): HealthPatternScreenOwner => ({
        get windows() {
          return windows.current;
        },
        ownsData: alive,
        canAct: active,
        launchSelected,
        openSource: jest.fn(),
        subscribe: callback => {
          listeners.add(callback);
          return () => {
            listeners.delete(callback);
          };
        },
      }),
      [],
    );
    return (
      <OverviewHealthPatternContent
        owner={owner}
        recommendationAction={
          intent.requested ? undefined : (
            <AppButton
              title="다른 질문 보기"
              onPress={intent.requestOtherQuestions}
            />
          )
        }
      />
    );
  }
  await render(<Mounted />);
  for (const plan of initial)
    expect(screen.getByText(healthPatternQuestion(plan))).toBeVisible();
  expect(screen.queryByText(healthPatternQuestion(novel))).toBeNull();
  expect(recommend).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '다른 질문 보기' }));
  expect(await screen.findByText(healthPatternQuestion(novel))).toBeVisible();
  for (const plan of initial)
    expect(screen.getByText(healthPatternQuestion(plan))).toBeVisible();
  expect(screen.getAllByTestId(/^health-pattern-question-/)).toHaveLength(4);
  expect(screen.getAllByText(t('healthPatterns.questions'))).toHaveLength(1);
  expect(screen.queryByText(/AI 추천|AI가 만든|앱 추천/u)).toBeNull();
  await fireEvent.press(screen.getByTestId('health-pattern-question-3'));
  expect(await screen.findByText(prior.statement)).toBeVisible();
  expect(launchSelected).toHaveBeenCalledTimes(1);
  expect(launchSelected.mock.calls[0]?.[0]).toMatchObject({ plan: novel });
  for (const next of [false, true])
    await act(async () => {
      visible = next;
      for (const listener of listeners) listener();
    });
  expect(screen.getByText(prior.statement)).toBeVisible();
  expect(screen.getByTestId('health-pattern-question-3')).toBeVisible();
  expect(recommend).toHaveBeenCalledTimes(1);
});
