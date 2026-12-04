import { open, type DB } from '@op-engineering/op-sqlite';
import {
  act,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createSecureOverviewReader } from '../../storage/secureOverviewReader';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  deferOverviewDisplaySteps,
  gate,
  readonlyOpen,
  seed,
  seedOverviewChartSamples,
  captureColdChartTrace,
} from './testSupport/overviewReadOnlySnapshotFixture';
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-only',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
test.each([
  'healthy',
  'startup-writer',
  'denied',
  'empty',
  'late-unlock',
  'wake-still-denied',
] as const)(
  'stock selected charts and Recent Changes distinguish cold readiness, empty, and denial [%s]',
  async mode => {
    const previous = NativeModules.ConversationExecutionModule;
    const initialPhase = AppState.currentState;
    const fixture = openOpSqliteFileQueue();
    const app = captureOverviewAppState();
    let unlocked =
      mode === 'healthy' || mode === 'empty' || mode === 'startup-writer';
    const protectedDataAvailable = jest.fn(async () => unlocked);
    NativeModules.ConversationExecutionModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      protectedDataAvailable,
      encounterProtectedDataGeneration: async () =>
        '00000000-0000-4000-8000-000000000001',
    };
    await fixture.database.execute('PRAGMA journal_mode=WAL');
    const repo = await seed(fixture.database);
    await saveOverviewMetricSelection(repo, ['sleep', 'steps', 'bodyMass']);
    if (
      mode === 'healthy' ||
      mode === 'late-unlock' ||
      mode === 'startup-writer'
    ) {
      await seedOverviewChartSamples(repo);
    }
    const connection = guardedNativeDatabase(fixture.database) as unknown as DB;
    const writerReady = gate();
    const writerEntered = gate();
    const releaseStartupWriter = gate();
    let write: Promise<unknown> | undefined;
    const ready = jest.fn(() => writerReady.reached);
    const key = jest.fn(async () => 'synthetic-test-key');
    jest.mocked(open).mockClear();
    jest.mocked(open).mockImplementation(() => {
      const reader = readonlyOpen(fixture.filename, () => {});
      return {
        ...reader,
        closeOwnedPhysical: async () => reader.close(),
      } as unknown as DB;
    });
    const isolated = jest.mocked(readIsolatedOverview);
    isolated.mockClear();
    const reader = createSecureOverviewReader(
      ready,
      () => connection,
      key,
      'synthetic.sqlite',
    );
    isolated.mockImplementation(reader);
    const { releaseSteps, readDisplaySteps } = deferOverviewDisplaySteps(
      reader.readDisplaySteps,
    );
    Object.assign(isolated, { readDisplaySteps });
    const finishTrace = captureColdChartTrace(mode);
    AppState.currentState = 'unknown';
    const view = await render(<OverviewMetrics onEdit={() => {}} />);
    try {
      expect(
        screen.getByTestId('overview-recent-changes-skeleton', {
          includeHiddenElements: true,
        }),
      ).toBeTruthy();
      expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
      expect(ready).not.toHaveBeenCalled();
      expect(key).not.toHaveBeenCalled();
      await act(async () => app.move('active'));
      expect(ready).toHaveBeenCalledTimes(1);
      expect(key).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
      if (mode === 'startup-writer') {
        write = connection.transaction(async tx => {
          await tx.execute('CREATE TABLE synthetic_startup_import(id INTEGER)');
          writerEntered.release();
          await releaseStartupWriter.reached;
        });
        await writerEntered.reached;
      }
      await act(async () => writerReady.release());
      if (mode === 'startup-writer') {
        // A foreground startup writer can outlast the previous chart timeout.
        await act(
          async () => new Promise(resolve => setTimeout(resolve, 2700)),
        );
        expect(open).not.toHaveBeenCalled();
        expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
        await act(async () => {
          releaseStartupWriter.release();
          await write;
        });
      }
      if (
        mode === 'denied' ||
        mode === 'late-unlock' ||
        mode === 'wake-still-denied'
      ) {
        expect(
          await screen.findByTestId('overview-metric-load-error'),
        ).toBeVisible();
        expect(open).not.toHaveBeenCalled();
        expect(screen.queryByTestId('overview-recent-change-steps')).toBeNull();
        expect(readDisplaySteps).not.toHaveBeenCalled();
        const deniedProbes = protectedDataAvailable.mock.calls.length;
        if (mode === 'late-unlock' || mode === 'wake-still-denied') {
          unlocked = mode === 'late-unlock';
          await act(async () =>
            DeviceEventEmitter.emit('ConversationExecutionChanged', {
              kind: 'protectedData',
              available: true,
            }),
          );
          if (mode === 'late-unlock') {
            expect(
              await screen.findByTestId('overview-metric-summary-steps'),
            ).toBeVisible();
            expect(open).toHaveBeenCalledTimes(1);
            await act(async () => releaseSteps.release());
            expect(
              await screen.findByTestId('overview-recent-change-steps'),
            ).toBeVisible();
            expect(readDisplaySteps).toHaveBeenCalledTimes(1);
            expect(open).toHaveBeenCalledTimes(2);
            expect(
              screen.queryByTestId('overview-metric-load-error'),
            ).toBeNull();
          } else {
            expect(
              await screen.findByTestId('overview-metric-load-error'),
            ).toBeVisible();
            expect(open).not.toHaveBeenCalled();
            const attempts = isolated.mock.calls.length;
            await act(async () =>
              DeviceEventEmitter.emit('ConversationExecutionChanged', {
                kind: 'protectedData',
                available: true,
              }),
            );
            expect(isolated).toHaveBeenCalledTimes(attempts);
            expect(readDisplaySteps).not.toHaveBeenCalled();
          }
          expect(protectedDataAvailable.mock.calls.length).toBeGreaterThan(
            deniedProbes,
          );
        }
      } else {
        await waitFor(() =>
          expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
        );
        const summaries = ['sleep', 'steps', 'bodyMass'] as const;
        for (const name of summaries)
          expect(
            screen.getByTestId('overview-metric-summary-' + name),
          ).toBeVisible();
        expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
        expect(isolated).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('overview-metric-heartRate')).toBeNull();
        const recent = within(
          screen.getByTestId('overview-recent-changes-content'),
        );
        if (mode === 'healthy' || mode === 'startup-writer') {
          expect(
            recent.queryByTestId('overview-recent-change-steps'),
          ).toBeNull();
          await act(async () => releaseSteps.release());
          expect(
            await recent.findByTestId('overview-recent-change-steps'),
          ).toBeVisible();
          expect(readDisplaySteps).toHaveBeenCalledTimes(1);
          expect(open).toHaveBeenCalledTimes(2);
          expect(
            recent.getByTestId('overview-recent-change-sleep'),
          ).toBeVisible();
        } else {
          await act(async () => releaseSteps.release());
          await waitFor(() =>
            expect(readDisplaySteps).toHaveBeenCalledTimes(1),
          );
          await act(async () => readDisplaySteps.mock.results[0]?.value);
          expect(open).toHaveBeenCalledTimes(2);
          const steps = within(screen.getByTestId('overview-metric-steps'));
          expect(
            steps.getByText('최근 14일과 오늘에 기록이 없어요.'),
          ).toBeVisible();
          expect(steps.queryByText('기록을 불러오지 못했어요.')).toBeNull();
          expect(
            recent.getByText('비교할 기록이 충분하지 않아요.'),
          ).toBeVisible();
        }
      }
    } finally {
      finishTrace();
      writerReady.release();
      releaseStartupWriter.release();
      await Promise.allSettled([write]);
      await view.unmount();
      releaseSteps.release();
      app.restore();
      AppState.currentState = initialPhase;
      NativeModules.ConversationExecutionModule = previous;
      await fixture.close();
    }
  },
);
