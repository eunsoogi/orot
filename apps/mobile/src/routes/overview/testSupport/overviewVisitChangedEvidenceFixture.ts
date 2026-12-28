import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { installOverviewVisitReplyLifecycle } from './overviewVisitReplyLifecycle';

jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'openLocalStorage',
  ),
);
jest.mock(
  '../../../aiFeatures/integration/visitQuestionsContextLoader',
  () => ({
    loadVisitQuestionsContext: async () =>
      require('../../../agent/visitQuestions/localContext'),
  }),
);
jest.mock('../../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));

export type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
export const generated =
  '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?';

installOverviewVisitReplyLifecycle();

/** One more night in the period that the saved question cites. */
export const addNight = (f: Fixture, day = '2026-10-03T01') =>
  f.records.put('health_observation', {
    ...f.observation,
    id: 'added-night',
    effectiveAt: `${day}:10:00Z`,
    endedAt: `${day}:20:00Z`,
    value: { kind: 'text', text: '3' },
  });
