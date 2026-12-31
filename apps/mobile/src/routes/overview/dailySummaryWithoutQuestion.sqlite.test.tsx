import { mealPhotoSettingsFixture } from '../../diet/testSupport/mealPhotoSettingsFixture';
import '../../../test-support/mocks/conversationExecution';
import type { ComponentProps } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { ConversationReportTask } from '../../aiFeatures/integration/ConversationReportTask';
import { DailyReportFlowScreen } from '../../aiFeatures/integration/DailyReportFlowScreen';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import {
  addedMaterial,
  makeSummary,
  recordSummaryRequests,
  seedSummaryDay,
  summaryDay as identity,
} from '../../aiFeatures/integration/testSupport/settingsDailySummary';
import { agreeToMealPhotos } from '../../diet/testSupport/agreeToMealPhotos';
import {
  olderDailyRows,
  rewriteStoredConsent,
} from '../../diet/testSupport/rewriteStoredConsent';
import { t } from '../../i18n';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { OverviewDailyReportNativeBody } from './OverviewDailyReportNativeBody';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';

const generatedAt = '2035-01-01T09:00:00.000Z';
const summary = '합성 일일 요약 본문';
const saved = {
  status: 'saved' as const,
  runId: 'run-1',
  revision: 1,
  context: { identity, generationCutoff: '2035-01-01T00:00:00.000Z' },
  report: {
    generatedAt,
    supportedContext: [],
    observations: [
      {
        text: summary,
        sourceReferences: [{ source: 'health_observation', recordId: 'syn' }],
      },
    ],
    followUpQuestions: [],
    coverage: [],
  },
};

let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
let sent: string[];
let app: ReturnType<typeof captureOverviewAppState>;
let sessions: ReturnType<typeof createConversationSessions>;
/** Every place that starts a summary ends in the shipping service. */
const start = jest.fn(() => {
  makeSummary(f.database).catch(() => undefined);
  return {
    status: 'started' as const,
    result: new Promise<never>(() => {}),
    cancel: jest.fn(),
  };
});
const sendMessage = jest.fn(async () => {
  await makeSummary(f.database);
  return { status: 'unavailable' as const };
});
beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  app = captureOverviewAppState();
  sessions = createConversationSessions();
  AppState.currentState = 'active';
  f = await mealPhotoSettingsFixture();
  await f.reset();
  await agreeToMealPhotos(f);
  await rewriteStoredConsent(f.grants, olderDailyRows);
  await seedSummaryDay(f.database);
  sent = recordSummaryRequests();
});
afterEach(() => {
  sessions.dispose();
  f.end();
  app.restore();
  jest.restoreAllMocks();
});

const report = (known: boolean) =>
  ({
    dailyReport: {
      active: () => null,
      lookup: async () => (known ? saved : { status: 'empty' as const }),
      preview: async () => ({ status: 'empty' as const }),
      retain: () => () => {},
      start,
      pendingRecovery: async () => [],
      resumeRecovery: jest.fn(),
      retainResult: jest.fn(),
    },
    sendRagMessage: sendMessage,
    dailyReportSources: jest.fn(),
    overviewDailyEligibility: async () => 'today' as const,
  }) as unknown as AiFeatureServices;
const leave = { onBack: jest.fn(), onChat: jest.fn(), onOpenSource: jest.fn() };
const watch = () => () => {};

type BodyProps = ComponentProps<typeof OverviewDailyReportNativeBody>;
const overviewBody = () => (
  <OverviewDailyReportNativeBody
    {...({
      lease: {
        current: () => ({ value: saved }),
        captureActions: () => () => true,
        subscribe: watch,
        retire: jest.fn(),
        openCitation: jest.fn(),
        beginUpdate: () => ({
          previous: { value: saved },
          current: () => true,
          adopt: jest.fn(),
          finish: jest.fn(),
        }),
      },
      sharedPublication: {
        subscribeScene: watch,
        subscribe: watch,
        epoch: () => 1,
        readSequence: () => 1,
      },
      store: { ...sessions, sendOwnedPrompt: sendMessage },
      sessionId: sessions.getSnapshot().activeId,
      sessionCurrent: () => true,
      isCurrent: () => true,
      confirmProtection: async () => true,
      onOpenSource: () => null,
      services: report(true),
    } as unknown as BodyProps)}
  />
);

const places: [string, string, () => React.JSX.Element][] = [
  [
    'the report screen',
    t('dailyReport.generate'),
    () => (
      <DailyReportFlowScreen
        services={report(false)}
        routeKey="direct-route"
        providerSelection={null}
        fallback={null}
        inline
        {...leave}
      />
    ),
  ],
  [
    'the reminder card',
    t('dailyReport.regenerate'),
    () => (
      <ConversationReportTask
        card={{
          id: 'daily-reminder:2035-01-01',
          createdAt: generatedAt,
          revision: 1,
          task: {
            kind: 'daily_report',
            identity,
            reminder: true,
            report: { identity, runId: 'run-1', revision: 1 },
          },
        }}
        services={report(true)}
        {...leave}
      />
    ),
  ],
  ['the overview card', '다시 분석하기', overviewBody],
];

test.each(places)(
  'pressing the button on %s makes the summary with an older consent, without a question',
  async (_name, button, place) => {
    const older = await f.grants.read('conversation');
    const view = await render(place());
    await fireEvent.press(await screen.findByText(button));
    for (const phase of ['inactive', 'background', 'active'] as const)
      await act(async () => app.move(phase));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.join('')).not.toContain(addedMaterial);
    expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
    expect(screen.queryByText(/동의/)).toBeNull();
    expect(await f.grants.read('conversation')).toEqual(older);
    await view.unmount();
  },
);
