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
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createSecureOverviewReader } from '../../storage/secureOverviewReader';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  gate,
  readonlyOpen,
  seed,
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
    };
    await fixture.database.execute('PRAGMA journal_mode=WAL');
    const repo = await seed(fixture.database);
    await saveOverviewMetricSelection(repo, ['sleep', 'steps', 'bodyMass']);
    if (
      mode === 'healthy' ||
      mode === 'late-unlock' ||
      mode === 'startup-writer'
    ) {
      for (const delta of [1, 8]) {
        const date = new Date(Date.now() - delta * 86_400_000).toISOString();
        for (const [concept, amount, unit] of [
          ['step_count', 6200 - delta * 100, 'count'],
          ['body_mass', 70 + delta / 10, 'kg'],
        ] as const) {
          const row = healthObservation(concept + delta, concept, date);
          await repo.put('health_observation', {
            ...row,
            ingestedAt: new Date().toISOString(),
            value: { kind: 'quantity', amount, unit },
          });
        }
        await repo.put('health_observation', {
          ...healthObservation(
            'sleep-' + delta,
            'HKCategoryTypeIdentifierSleepAnalysis',
            date,
            'healthkit',
            'imported',
            new Date(Date.parse(date) + 28_800_000).toISOString(),
          ),
          ingestedAt: new Date().toISOString(),
        });
      }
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
    isolated.mockImplementation(
      createSecureOverviewReader(
        ready,
        () => connection,
        key,
        'synthetic.sqlite',
      ),
    );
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
              await screen.findByTestId('overview-recent-change-steps'),
            ).toBeVisible();
            expect(open).toHaveBeenCalledTimes(1);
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
            recent.getByTestId('overview-recent-change-steps'),
          ).toBeVisible();
          expect(
            recent.getByTestId('overview-recent-change-sleep'),
          ).toBeVisible();
        } else {
          expect(
            recent.queryByTestId('overview-recent-change-steps'),
          ).toBeNull();
          expect(
            recent.getByText('비교할 기록이 충분하지 않아요.'),
          ).toBeVisible();
        }
      }
    } finally {
      writerReady.release();
      releaseStartupWriter.release();
      await Promise.allSettled([write]);
      await view.unmount();
      app.restore();
      AppState.currentState = initialPhase;
      NativeModules.ConversationExecutionModule = previous;
      await fixture.close();
    }
  },
);
