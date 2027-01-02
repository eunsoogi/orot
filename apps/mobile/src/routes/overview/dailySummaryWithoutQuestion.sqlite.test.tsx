import { mealPhotoSettingsFixture } from '../../diet/testSupport/mealPhotoSettingsFixture';
import '../../../test-support/mocks/conversationExecution';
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
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { retainDailyReportPublication } from './retainDailyReportPublication';
import {
  createOverviewDailyPublication,
  type SavedOverviewDailyReport,
} from './overviewDailyPublication';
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
let overviewPublication: SavedOverviewDailyReport | undefined;
const overviewEligibility = jest.fn(async () => 'today' as const);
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
  return { status: 'failure' as const, kind: 'unavailable' as const };
});
beforeEach(async () => {
  jest.clearAllMocks();
  overviewPublication = undefined;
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
    overviewDailyEligibility: overviewEligibility,
  }) as unknown as AiFeatureServices;
const leave = { onBack: jest.fn(), onChat: jest.fn(), onOpenSource: jest.fn() };
/** The saved native detail is admitted from the actual persisted head, not a
 * new lookalike publication on each render. Its send owns a real durable turn. */
async function prepareOverviewBody() {
  await makeSummary(f.database);
  const result = await createDailyReportStorage(f.database).lookup(
    identity,
    undefined,
    'overview-presentation',
  );
  if (result.status !== 'saved') throw new Error('Missing saved Daily report');
  const database = f.database;
  overviewPublication = {
    status: 'saved',
    value: result,
    presentationOwner: () => f.database === database,
  };
  // The assertion counts only the tested button's actual model requests, not
  // the initial saved head above.
  sent.length = 0;
  sessions.dispose();
  const storage = createConversationArtifactStorage(database);
  let next = 0;
  sessions = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => 'daily-without-question-' + ++next,
      now: () => generatedAt,
    }),
  });
}
function overviewBody() {
  const publication = overviewPublication;
  if (!publication) throw new Error('Missing prepared Daily report');
  const navigation = createNavigationController<AppNavigationRoute>('root');
  const origin = navigation.getSnapshot().currentRoute;
  const detail = navigation.push('overview-daily-summary');
  if (!detail) throw new Error('Missing native Daily route');
  const lease = retainDailyReportPublication({
    navigation,
    origin,
    detail,
    initial: publication,
    published: () => publication,
  });
  if (!lease) throw new Error('Missing retained saved Daily lease');
  const sessionId = sessions.getSnapshot().activeId;
  return (
    <OverviewDailyReportNativeBody
      lease={lease}
      sharedPublication={createOverviewDailyPublication()}
      store={sessions}
      sessionId={sessionId}
      sessionCurrent={() => sessions.getSnapshot().activeId === sessionId}
      isCurrent={() => navigation.getSnapshot().currentRoute === detail}
      confirmProtection={async () => true}
      onOpenSource={() => null}
      services={report(true)}
    />
  );
}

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
    if (place === overviewBody) await prepareOverviewBody();
    const view = await render(place());
    await fireEvent.press(await screen.findByText(button));
    for (const phase of ['inactive', 'background', 'active'] as const)
      await act(async () => app.move(phase));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.join('')).not.toContain(addedMaterial);
    expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
    expect(screen.queryByText(/동의/)).toBeNull();
    expect(await f.grants.read('conversation')).toEqual(older);
    if (place === overviewBody) {
      expect(overviewEligibility).toHaveBeenCalledTimes(1);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(
        await createDailyReportStorage(f.database).lookup(identity),
      ).toMatchObject({
        status: 'saved',
        revision: overviewPublication!.value.revision + 1,
      });
    }
    await view.unmount();
  },
);
