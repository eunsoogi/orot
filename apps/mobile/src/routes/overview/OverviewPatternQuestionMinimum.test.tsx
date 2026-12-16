import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import {
  healthPatternPlanFor,
  type HealthPatternMetric,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import { weekdayWeekendGroup } from '../../healthEvidence/healthContext/healthPatternWeekdayWeekend';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { t } from '../../i18n';
import { ConversationComposerFocusScope } from '../../ragConversation/ConversationComposerFocus';
import { ConversationSessionsProvider } from '../../ragConversation/ConversationSessionsContext';
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import type { HealthPatternReadOwner } from './healthPatternScreenTypes';
import { OverviewOwnedAnalysisRoute } from './OverviewOwnedAnalysisRoute';

let previousPhase: typeof AppState.currentState;
beforeEach(() => {
  previousPhase = AppState.currentState;
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = previousPhase;
});

function weekpart(metric: HealthPatternMetric) {
  return healthPatternPlanFor(
    metric,
    metric,
    'same_civil_day',
    weekdayWeekendGroup,
  )!;
}
const dataBacked = [
  weekpart('steps'),
  weekpart('asleep-duration'),
  weekpart('workout-sessions'),
  healthPatternPlanFor(
    'body-mass',
    'systolic-pressure',
    'same_civil_day',
    'lower_vs_upper_observed',
  )!,
  healthPatternPlanFor(
    'asleep-duration',
    'steps',
    'following_civil_day',
    'lower_vs_upper_observed',
  )!,
  weekpart('body-mass'),
  weekpart('systolic-pressure'),
];
const current = () => true;
const ownership = { isCurrent: current, subscribe: () => () => {} };
const buttons = () => screen.queryAllByTestId(/^health-pattern-question-/u);

function fixture(
  count: number,
  outcome: 'non-comparable' | 'model-unavailable' = 'non-comparable',
) {
  const plans = dataBacked.slice(0, count);
  const launch = jest.fn<
    ReturnType<HealthPatternReadOwner['launch']>,
    Parameters<HealthPatternReadOwner['launch']>
  >(async () => ({ status: outcome }));
  const recommended = jest.fn(async () => []);
  type ReadSummary = NonNullable<
    AiFeatureServices['readCommittedHealthPatternSummary']
  >;
  const readSummary = jest.fn<ReturnType<ReadSummary>, Parameters<ReadSummary>>(
    async ({ window }) => ({
      status: 'ready' as const,
      window,
      availability: plans.map((plan, index) => ({
        planId: plan.id,
        comparablePairs: 12 - index,
        selectedReferenceCount: 2 * (12 - index),
        lowerCount: 12 - index - Math.min(4, 8 - index),
        upperCount: Math.min(4, 8 - index),
        coverage: 'comparable' as const,
      })),
    }),
  );
  const services: AiFeatureServices = {
    ...createAiFeatureServices({ authorize: async () => 'authorized' }, {}),
    readCommittedHealthPatternSummary: readSummary,
    recommendHealthPatterns: recommended,
    healthPatternRoute: {
      async acquire({ signal }: { signal: AbortSignal }) {
        return {
          signal,
          isCurrent: () => !signal.aborted,
          confirm: async () => !signal.aborted,
          dispose: () => {},
          launch,
          readSource: async () => ({ status: 'changed' as const }),
        };
      },
    },
  };
  return {
    launch,
    recommended,
    readSummary,
    plans,
    view: (
      <ConversationSessionsProvider>
        <ConversationComposerFocusScope enabled>
          <OverviewOwnedAnalysisRoute
            kind="health-summary"
            ownership={ownership}
            isCurrent={current}
            onOpenSource={() => {}}
            services={services}
          />
        </ConversationComposerFocusScope>
      </ConversationSessionsProvider>
    ),
  };
}

test.each([0, 1, 2, 3, 4, 5, 7])(
  'the owned entry keeps verified choices first with %i eligible categories in every period',
  async count => {
    const f = fixture(count);
    await render(f.view);
    await screen.findByTestId('health-pattern-other-questions');
    for (const [n, weeks] of [4, 2, 8].entries()) {
      const tab = screen.getByRole('tab', {
        name: t('healthPatterns.period', { weeks }),
      });
      if (n) await fireEvent.press(tab);
      await screen.findByTestId('health-pattern-other-questions');
      expect(tab).toHaveProp('accessibilityState', {
        selected: true,
        disabled: false,
      });
      expect(
        healthContextDays(f.readSummary.mock.calls[n]![0].window),
      ).toHaveLength(7 * weeks);
      expect(buttons()).toHaveLength(Math.max(3, Math.min(count, 5)));
      expect(
        new Set(buttons().map(row => row.props.accessibilityLabel)).size,
      ).toBe(buttons().length);
      for (const [index, plan] of f.plans.slice(0, 5).entries()) {
        expect(buttons()[index]).toHaveTextContent(healthPatternQuestion(plan));
      }
    }
    expect(screen.getByText(t('healthPatterns.composer'))).toBeVisible();
    expect(f.recommended).not.toHaveBeenCalled();
    expect(f.launch).not.toHaveBeenCalled();
    if (count > 0) {
      await fireEvent.press(buttons()[Math.min(count, 5) - 1]!);
      expect(
        await screen.findByText(t('healthPatterns.nonComparable')),
      ).toBeVisible();
      expect(f.launch).toHaveBeenCalledTimes(1);
      expect(f.launch.mock.calls[0]?.[2].weeks).toBe(8);
      expect(f.launch.mock.calls[0]?.[1]).toEqual(
        f.readSummary.mock.calls[2]![0].window,
      );
      expect(screen.queryByTestId('health-pattern-result')).toBeNull();
    }
  },
);

test('an offered answer uses the same owned period and displays its result', async () => {
  const f = fixture(1);
  f.launch.mockResolvedValueOnce({
    status: 'ready',
    question: healthPatternQuestion(f.plans[0]!),
    period: '최근 4주',
    statement: '합성 비교 결과',
    comparison: '평일 1,000걸음 · 주말 2,000걸음',
    rule: '기록이 있는 월~금과 토~일을 비교했어요.',
    references: [],
  });
  await render(f.view);
  await screen.findByTestId('health-pattern-other-questions');
  await fireEvent.press(buttons()[0]!);
  expect(await screen.findByText('합성 비교 결과')).toBeVisible();
  expect(f.launch.mock.calls[0]?.[1]).toEqual(
    f.readSummary.mock.calls[0]?.[0].window,
  );
});

test('switching periods keeps a verified question without starting analysis or recommendations', async () => {
  const f = fixture(1, 'model-unavailable');
  await render(f.view);
  await screen.findByTestId('health-pattern-other-questions');
  const recentEightWeeks = screen.getByRole('tab', {
    name: t('healthPatterns.period', { weeks: 8 }),
  });
  await fireEvent.press(recentEightWeeks);
  await waitFor(() => expect(f.readSummary).toHaveBeenCalledTimes(2));
  expect(buttons()).toHaveLength(3);
  expect(buttons()[0]).toHaveTextContent(healthPatternQuestion(f.plans[0]!));
  expect(f.launch).not.toHaveBeenCalled();
  expect(f.recommended).not.toHaveBeenCalled();
  await fireEvent.press(buttons()[0]!);
  expect(
    await screen.findByText(t('healthPatterns.modelUnavailable')),
  ).toBeVisible();
  const submitted = f.launch.mock.calls[0];
  expect(submitted?.[2].weeks).toBe(8);
  expect(submitted?.[1]).toEqual(f.readSummary.mock.calls[1]?.[0].window);
  expect(screen.queryByTestId('health-pattern-result')).toBeNull();
});
