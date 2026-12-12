import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  Dimensions,
  NativeModules,
} from 'react-native';
import App from '../../../App';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test.each([
  ['lock', 320],
  ['owner', 1024],
  ['deleted', 320],
] as const)(
  'the default App opens exact saved Daily and rejects a retired body: %s at %ipx',
  async (retirement, width) => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width } });
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const date = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    let protectedData = true;
    const native = NativeModules.ConversationExecutionModule;
    // Emulate the operating-system signals only; the report is committed with the
    // stock producer and looked up through the guarded SQLite reader.
    const probe = jest.fn(async () =>
      protectedData
        ? {
            status: 'ready',
            window: '00000000-0000-4000-8000-000000000222',
            lock: '00000000-0000-4000-8000-000000000001',
          }
        : { status: 'denied' },
    );
    native.dailyReportPresentationState = probe;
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
    const fixture = await dailyArtifactFixture();
    const appointments = createAppointmentStore();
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
          aiFeatureServiceDependencies={{
            conversationFixture: () => fixture.services,
          }}
        />,
      );
      const open = await screen.findByTestId(
        'overview-artifact-daily-report-details',
      );
      await waitFor(() => expect(open).toBeEnabled());
      await fireEvent.press(open);
      const daily = await screen.findByTestId(
        'overview-analysis-daily-summary',
      );
      expect(daily).toBeVisible();
      expect(
        await within(daily).findByTestId('overview-daily-report-regenerate'),
      ).toBeEnabled();
      expect(screen.queryByTestId('overview-daily-report-detail')).toBeNull();
      expect(screen.queryByTestId('overview-analysis-back')).toBeNull();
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
      await waitFor(() =>
        expect(
          screen.queryByTestId('overview-analysis-daily-summary'),
        ).toBeNull(),
      );
      await waitFor(() =>
        expect(screen.getByTestId('navigation-back')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('navigation-back'));
      expect(await screen.findByTestId('overview-analysis-daily-summary')).toBe(
        daily,
      );
      expect(reportReads()).toBe(reads);
      const sourceReads = resolve.mock.calls.length;
      expect(sourceReads).toBeGreaterThan(0);
      const allReadsAfterSource = lookup.mock.calls.length;
      await act(async () => app.move('background'));
      await act(async () => app.move('active'));
      expect(await screen.findByTestId('overview-analysis-daily-summary')).toBe(
        daily,
      );
      expect(lookup).toHaveBeenCalledTimes(allReadsAfterSource);
      expect(resolve).toHaveBeenCalledTimes(sourceReads);

      await waitFor(() =>
        expect(screen.getByTestId('navigation-back')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('navigation-back'));
      expect(
        await screen.findByTestId('overview-artifact-daily-report-details'),
      ).toBe(open);
      expect(reportReads()).toBe(reads);
      await fireEvent.press(open);
      await within(
        await screen.findByTestId('overview-analysis-daily-summary'),
      ).findByTestId(sources.props.testID);

      if (retirement === 'lock') {
        protectedData = false;
        await act(async () => {
          DeviceEventEmitter.emit('ConversationExecutionChanged', {
            kind: 'protectedData',
            available: false,
          });
        });
      } else if (retirement === 'owner') {
        const replacement = await dailyArtifactFixture();
        try {
          await act(async () => {
            app.move('background');
            fixture.selectDatabase(replacement.database);
            app.move('active');
          });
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
      if (retirement === 'lock') expect(reportReads()).toBe(reads);
      expect(resolve).toHaveBeenCalledTimes(sourceReads);
    } finally {
      await mounted?.unmount();
      fixture.close();
      date.mockRestore();
      app.restore();
      AppState.currentState = phase;
      Dimensions.set({ window });
    }
  },
);
