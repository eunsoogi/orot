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
];
const current = () => true;
const ownership = { isCurrent: current, subscribe: () => () => {} };
const buttons = () => screen.getAllByTestId(/^health-pattern-question-/u);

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
        comparablePairs: 16 - index * 2,
        selectedReferenceCount: 32 - index * 4,
        lowerCount: 8 - index,
        upperCount: 8 - index,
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

test.each([0, 1, 2, 5])(
  'the owned analysis entry offers at least three distinct choices with %i eligible plans',
  async count => {
    const f = fixture(count);
    await render(f.view);
    await screen.findByTestId('health-pattern-other-questions');
    expect(buttons()).toHaveLength(Math.max(3, count));
    for (const [index, plan] of f.plans.entries()) {
      expect(
        screen.getByTestId(`health-pattern-question-${index}`),
      ).toHaveTextContent(healthPatternQuestion(plan));
    }
    expect(screen.getByText(t('healthPatterns.composer'))).toBeVisible();
    expect(f.recommended).not.toHaveBeenCalled();
    expect(f.launch).not.toHaveBeenCalled();
    if (count < 3) {
      await fireEvent.press(buttons().at(-1)!);
      expect(
        await screen.findByText(t('healthPatterns.nonComparable')),
      ).toBeVisible();
      expect(f.launch).toHaveBeenCalledTimes(1);
      expect(f.launch.mock.calls[0]?.[2].weeks).toBe(4);
      expect(screen.queryByTestId('health-pattern-result')).toBeNull();
    }
  },
);

test('switching periods leaves three starter questions without starting analysis or recommendations', async () => {
  const f = fixture(0, 'model-unavailable');
  await render(f.view);
  await screen.findByTestId('health-pattern-other-questions');
  const recentEightWeeks = screen.getByRole('tab', {
    name: t('healthPatterns.period', { weeks: 8 }),
  });
  await fireEvent.press(recentEightWeeks);
  await waitFor(() => expect(f.readSummary).toHaveBeenCalledTimes(2));
  expect(buttons()).toHaveLength(3);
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
