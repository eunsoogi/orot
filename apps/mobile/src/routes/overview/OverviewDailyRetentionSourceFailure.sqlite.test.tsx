import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { startConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import { overviewChoiceOptions } from '../../ragConversation/selectConversationChoice';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

// The report service and Conversation writer share one real synthetic database.
const body = 'overview-artifact-daily-report-body';
const modes = ['clean', 'lookup unavailable', 'discovery unavailable'] as const;
test.each(
  [false, true].flatMap(remoteProcessing =>
    modes.map(mode => ({ mode, remoteProcessing })),
  ),
)(
  'a mounted Daily generation with an exact current original: $mode, remote=$remoteProcessing',
  async ({ mode, remoteProcessing }) => {
    const f = await dailyArtifactFixture(
      ':memory:',
      identity,
      remoteProcessing,
    );
    const early =
      mode === 'lookup unavailable' || mode === 'discovery unavailable';
    const discovery = f.data.summaryArtifactDiscovery;
    if (mode === 'discovery unavailable')
      delete f.data.summaryArtifactDiscovery;
    const lookup = f.services.dailyReport.lookup.bind(f.services.dailyReport);
    let lookupFailed = false;
    jest
      .spyOn(f.services.dailyReport, 'lookup')
      .mockImplementation(async (day, signal, modeArg) => {
        const result = await lookup(day, signal, modeArg);
        if (
          mode === 'lookup unavailable' &&
          !lookupFailed &&
          modeArg === 'overview-presentation' &&
          result.status === 'saved'
        ) {
          lookupFailed = true;
          return { status: 'error' };
        }
        return result;
      });
    const storage = createConversationArtifactStorage(f.database);
    let counter = 0;
    const store = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => `daily-retention-${++counter}`,
        now: () => new Date().toISOString(),
      }),
    });
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe: () => () => undefined,
    });
    const record = await f.repository.get(
      'health_observation',
      reportObservation.id,
    );
    expect(record).toEqual(reportObservation);
    const view = await render(
      <Mounted active store={store} services={f.services} />,
    );
    const session = () => {
      const snapshot = store.getSnapshot();
      return snapshot.sessions.find(item => item.id === snapshot.activeId)!;
    };
    try {
      await fireEvent.press(
        await screen.findByTestId('overview-artifact-daily-report-create'),
      );
      await waitFor(() => {
        expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1);
        expect(session().busy).toBe(false);
        if (early) return;
        expect(
          session().messages.some(
            message => message.role === 'assistant' && !message.incomplete,
          ),
        ).toBe(true);
      });
      const saved = await f.reportStorage.lookup(identity);
      if (saved.status !== 'saved')
        throw new Error('Expected the same committed Daily report');
      const finalRequests = () =>
        f.generate.mock.calls.filter(([request]) =>
          request.messages.some(
            message =>
              message.role === 'user' &&
              typeof message.content === 'string' &&
              message.content.includes('"facts":['),
          ),
        );
      expect(finalRequests()).toHaveLength(1);
      if (remoteProcessing) expect(f.authorize).toHaveBeenCalled();
      expect(
        await f.repository.get('health_observation', reportObservation.id),
      ).toEqual(record);
      const expectedArtifact = [{ id: expect.any(String), run: saved.runId }];
      const artifacts = async () =>
        (
          await f.database.execute(
            "SELECT id,json_extract(result_json,'$.dailyReport.runId') AS run FROM conversation_artifacts WHERE json_type(result_json,'$.dailyReport')='object'",
          )
        ).rows;
      if (early) {
        expect(session().error).toBe(t('ragConversation.failureRetrieval'));
        expect(session().unsavedCount ?? 0).toBe(0);
        expect(await artifacts()).toEqual([]);
        expect(await screen.findByTestId(body)).toBeVisible();
        if (mode === 'lookup unavailable') expect(lookupFailed).toBe(true);
        else Object.assign(f.data, { summaryArtifactDiscovery: discovery });
        await act(async () => {
          const retry = startConversationReportTurn(
            store,
            () => true,
            f.services.sendRagMessage,
            undefined,
            'direct-user-tap',
            overviewChoiceOptions,
          );
          expect(retry).toBeDefined();
          await retry;
        });
        expect(session().error).toBe('');
        expect(await artifacts()).toEqual(expectedArtifact);
        expect(await f.reportStorage.lookup(identity)).toEqual(saved);
        expect(screen.getByTestId(body)).toBeVisible();
        expect(f.services.sendRagMessage).toHaveBeenCalledTimes(2);
        expect(finalRequests()).toHaveLength(1);
      } else {
        expect(session().error).toBe('');
        expect(await artifacts()).toEqual(expectedArtifact);
        expect(await screen.findByTestId(body)).toBeVisible();
      }
    } finally {
      await view.unmount();
      store.dispose();
      f.close();
      AppState.currentState = previous;
      jest.restoreAllMocks();
    }
  },
);
