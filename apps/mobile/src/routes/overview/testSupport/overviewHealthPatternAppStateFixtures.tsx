import { screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { AiFeatureServices } from '../../../aiFeatures/integration/featureServiceTypes';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { subscribeHealthPatternPresentationLoss } from '../../../aiFeatures/integration/healthPatternPresentationLoss';
import {
  PersonalToolSourceRoute,
  type PersonalSourceLease,
} from '../../../ragConversation/personalToolSourceRoute';
import { ConversationSessionsProvider } from '../../../ragConversation/ConversationSessionsContext';
import { OverviewOwnedAnalysisRoute } from '../OverviewOwnedAnalysisRoute';
import type {
  ComparableHealthPattern,
  HealthPatternReadOwner,
  HealthPatternRouteCapability,
} from '../healthPatternScreenTypes';

export const output: ComparableHealthPattern = {
  status: 'ready',
  question: '합성 건강 질문',
  period: '최근 4주',
  statement: '합성 비교를 완료했어요.',
  comparison: '평일과 주말의 합성 관측값',
  rule: '비교 기준',
  references: [
    {
      sourceKind: 'personal_record',
      sourceId: 'synthetic-record',
      sourceRevision: '1',
      evidenceId: 'synthetic-value',
      evidenceRevision: '1',
      locator: { kind: 'synthetic-observation' },
      unit: 'kg',
      effectiveTime: '2026-09-02T00:00:00Z',
      reviewState: 'unknown',
    },
  ],
};
const plan = healthPatternPlanFor(
  'steps',
  'steps',
  'same_civil_day',
  'weekday_vs_weekend_observed',
)!;
const current = () => true;
const ownership = { isCurrent: current, subscribe: () => () => {} };

export function appStateHarness() {
  const listeners = new Set<(status: AppStateStatus) => void>();
  const original = AppState.currentState;
  AppState.currentState = 'active';
  const spy = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
  return {
    set(phase: AppStateStatus) {
      AppState.currentState = phase;
      for (const listener of [...listeners]) listener(phase);
    },
    restore() {
      AppState.currentState = original;
      spy.mockRestore();
    },
  };
}

export function setup(
  real?: HealthPatternRouteCapability,
  openSource: ((lease: PersonalSourceLease) => boolean) | null = null,
) {
  const launch = jest.fn<
    ReturnType<HealthPatternReadOwner['launch']>,
    Parameters<HealthPatternReadOwner['launch']>
  >(async () => output);
  const read = jest.fn<
    ReturnType<
      NonNullable<AiFeatureServices['readCommittedHealthPatternSummary']>
    >,
    Parameters<
      NonNullable<AiFeatureServices['readCommittedHealthPatternSummary']>
    >
  >(async ({ window }) => ({
    status: 'ready' as const,
    window,
    availability: [
      {
        planId: plan.id,
        lowerCount: 1,
        upperCount: 1,
        comparablePairs: 2,
        selectedReferenceCount: 2,
        coverage: 'comparable' as const,
      },
    ],
  }));
  let revoke = () => {};
  const acquire = jest.fn<
    ReturnType<NonNullable<AiFeatureServices['healthPatternRoute']>['acquire']>,
    Parameters<NonNullable<AiFeatureServices['healthPatternRoute']>['acquire']>
  >(async scope => {
    if (real) {
      const owner = await real.acquire(scope);
      return owner && { ...owner, launch };
    }
    const { isCurrent, signal, retire } = scope;
    const ownsPresentation = () => !signal.aborted && isCurrent();
    const foreground = () =>
      ownsPresentation() && AppState.currentState === 'active';
    revoke = retire;
    return {
      signal,
      isCurrent: foreground,
      ownsPresentation,
      confirm: async () => foreground(),
      dispose: subscribeHealthPatternPresentationLoss(retire),
      launch,
      readSource: async () => ({ status: 'changed' }),
    };
  });
  const services = {
    healthPatternRoute: { acquire },
    readCommittedHealthPatternSummary: read,
  } as unknown as AiFeatureServices;
  return {
    launch,
    read,
    acquire,
    revoke: () => revoke(),
    ui: (
      <ConversationSessionsProvider>
        <PersonalToolSourceRoute.Provider value={openSource}>
          <OverviewOwnedAnalysisRoute
            kind="health-summary"
            ownership={ownership}
            isCurrent={current}
            onOpenSource={() => {}}
            services={services}
          />
        </PersonalToolSourceRoute.Provider>
      </ConversationSessionsProvider>
    ),
  };
}
export const question = () => screen.getByTestId('health-pattern-question-0');
export const answer = () => screen.queryByTestId('health-pattern-result');
