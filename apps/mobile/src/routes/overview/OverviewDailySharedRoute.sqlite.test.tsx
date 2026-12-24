import {
  expectSharedBackEnabled,
  requestSharedBack,
} from '../../../test-support/requestSharedBack';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, Dimensions } from 'react-native';
import App from '../../../App';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
import { createAppointmentStore } from '../../../test-support/appointmentStore';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import {
  exerciseDailyHistorySource,
  installDailyHistorySource,
} from './testSupport/overviewDailyHistoryJourney';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  expectOverviewDailyRegeneration,
  withDailyRecordCheck,
} from './testSupport/expectOverviewDailyRegeneration';
const scene = registerOverviewNativeSceneFixture();
const shared = 'overview-analysis-daily-summary';
const legacy = 'overview-daily-report-detail';
const goBack = async () => {
  await waitFor(() => expectSharedBackEnabled());
  await requestSharedBack();
};
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
test.each([
  ['regenerate', 320],
  ['lock', 320],
  ['owner', 1024],
  ['deleted', 320],
  ['absent', 320],
  ['denied', 320],
] as const)(
  'the default App handles the saved Daily scene boundary: %s at %ipx',
  async (retirement, width) => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width } });
    const app = captureDisplayTransitions();
    const date = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    let protectedData = true;
    const probe = jest.fn(async () =>
      protectedData
        ? {
            status: 'ready',
            window: '00000000-0000-4000-8000-000000000222',
            lock: '00000000-0000-4000-8000-000000000001',
          }
        : { status: 'denied' },
    );
    if (retirement !== 'absent') scene().dailyReportProbe(probe);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () =>
        AppState.currentState === 'background' ? 'background' : 'active',
      protectedDataAvailable: async () => protectedData,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe: () => () => {},
    });
    const fixture = withDailyRecordCheck(await dailyArtifactFixture());
    const appointments = createAppointmentStore();
    const restoreHistory = installDailyHistorySource(fixture.retention.options);
    let mounted: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const generation = fixture.services.dailyReport.start(identity, {
        kind: 'reuse_or_generate',
      });
      if (generation.status !== 'started')
        throw new Error('Daily seed refused');
      await generation.result;
      expect((await fixture.reportStorage.lookup(identity)).status).toBe(
        'saved',
      );
      const lookup = jest.spyOn(fixture.services.dailyReport, 'lookup');
      const resolve = jest.spyOn(fixture.services, 'dailyReportSources');
      mounted = await render(
        <App
          loadAppointments={async () => appointments.repository}
          loadRecordings={async () => []}
          loadHealthObservations={async () => []}
          aiFeatureServiceDependencies={fixture.appDependencies(
            retirement === 'regenerate',
          )}
        />,
      );
      const open = await screen.findByTestId(
        'overview-artifact-daily-report-details',
      );
      await waitFor(() => expect(open).toBeEnabled());
      if (retirement === 'absent' || retirement === 'denied') {
        const reads = lookup.mock.calls.length;
        if (retirement === 'denied') {
          await waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
          probe.mockResolvedValueOnce({ status: 'denied' });
        }
        await fireEvent.press(open);
        if (retirement === 'absent') {
          expect(await screen.findByTestId(legacy)).toBeVisible();
          expect(probe).not.toHaveBeenCalled();
        } else {
          await waitFor(() => expect(probe).toHaveBeenCalledTimes(3));
          expect(screen.queryByTestId(legacy)).toBeNull();
          expect(
            screen.queryByTestId('overview-daily-report-regenerate'),
          ).toBeNull();
        }
        expect(screen.queryByTestId(shared)).toBeNull();
        expect(resolve).not.toHaveBeenCalled();
        expect(lookup).toHaveBeenCalledTimes(reads);
        return;
      }
      await fireEvent.press(open);
      const daily = await screen.findByTestId(shared);
      expect(daily).toBeVisible();
      expect(
        await within(daily).findByTestId('overview-daily-report-regenerate'),
      ).toBeEnabled();
      if (retirement === 'regenerate')
        return await expectOverviewDailyRegeneration(fixture);
      expect(screen.queryByTestId(legacy)).toBeNull();
      expect(screen.getByTestId('assistant-profile-label')).toBeVisible();
      expect(screen.getByTestId('rag-conversation-composer')).toBeVisible();
      const sources = await within(daily).findByTestId(
        'overview-daily-report-source-detail-sources',
      );
      expect(resolve).toHaveBeenCalledTimes(0);
      const reportReads = () =>
        lookup.mock.calls.filter(
          ([, , mode]) => mode === 'overview-presentation',
        ).length;
      const reads = reportReads();
      expect(reads).toBeGreaterThan(0);
      await fireEvent.press(sources);
      const statistic = screen.queryByTestId(
        'overview-daily-report-source-detail-statistic-0',
      );
      if (statistic) await fireEvent.press(statistic);
      const source = await screen.findByTestId(
        'overview-daily-report-source-detail-statistic-0-member-0',
      );
      await fireEvent.press(source);
      await waitFor(() => expect(screen.queryByTestId(shared)).toBeNull());
      await goBack();
      expect(await screen.findByTestId(shared)).toBe(daily);
      await exerciseDailyHistorySource(goBack);
      expect(await screen.findByTestId(shared)).toBe(daily);
      expect(reportReads()).toBe(reads);
      const sourceReads = resolve.mock.calls.length;
      expect(sourceReads).toBeGreaterThan(0);
      const allReadsAfterSource = lookup.mock.calls.length;
      await act(async () => app.move('background'));
      await act(async () => app.move('active'));
      expect(await screen.findByTestId(shared)).toBe(daily);
      expect(lookup).toHaveBeenCalledTimes(allReadsAfterSource);
      expect(resolve).toHaveBeenCalledTimes(sourceReads);
      await goBack();
      expect(
        await screen.findByTestId('overview-artifact-daily-report-details'),
      ).toBe(open);
      expect(reportReads()).toBe(reads);
      await fireEvent.press(open);
      await within(await screen.findByTestId(shared)).findByTestId(
        sources.props.testID,
      );
      if (retirement === 'lock') {
        const link = screen.getByTestId(sources.props.testID);
        const checks = probe.mock.calls.length;
        protectedData = false;
        await act(async () => scene().lock());
        expect(screen.getByTestId(sources.props.testID)).toBe(link);
        expect(link).toBeEnabled();
        await fireEvent.press(link);
        expect(resolve).toHaveBeenCalledTimes(sourceReads);
        protectedData = true;
        await act(async () => scene().unlock());
        expect(screen.getByTestId(sources.props.testID)).toBe(link);
        expect(probe).toHaveBeenCalledTimes(checks);
        expect(reportReads()).toBe(reads);
        return;
      } else if (retirement === 'owner') {
        const replacement = await dailyArtifactFixture();
        try {
          await exerciseDailyHistorySource(goBack, () =>
            act(async () => {
              app.move('background');
              fixture.selectDatabase(replacement.database);
              app.move('active');
            }),
          );
        } finally {
          replacement.close();
        }
      } else {
        const materials = await listGeneratedReports(
          fixture.database,
          undefined,
          true,
        );
        const row = materials.find(item => item.kind === 'daily_report');
        if (!row) throw new Error('Expected the saved Daily material');
        const remove = await protectedConversationCatalogRemoval(
          fixture.database,
          owner => owner === fixture.database,
        )(row, new AbortController().signal, () => true);
        await act(async () => expect(await remove?.()).toBe(true));
        expect((await fixture.reportStorage.lookup(identity)).status).toBe(
          'deleted',
        );
      }
      await waitFor(() =>
        expect(
          screen.queryByTestId(sources.props.testID, {
            includeHiddenElements: true,
          }),
        ).toBeNull(),
      );
      expect(resolve).toHaveBeenCalledTimes(sourceReads);
    } finally {
      await mounted?.unmount();
      fixture.close();
      date.mockRestore();
      restoreHistory.mockRestore();
      app.restore();
      Dimensions.set({ window });
    }
  },
);
