import '../testSupport/activeSettingsSyncProtection';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import { createHealthKitSyncProgressPublisher } from '../../healthkit/syncProgress';
import { runHealthKitAutoSync } from '../../healthkit/autoSync';
import {
  healthKitAutoSyncCheckpointKey,
  loadHealthKitAutoSyncStatus,
} from '../../healthkit/autoSyncCheckpoint';
import { requestAndRefreshHealthKitAutoSync } from '../../healthkit/autoSyncSettings';
import { MemoryObservationRepository } from '../../healthkit/commonObservations/testSupport';
import {
  healthKit,
  observedAt,
  page,
} from '../../healthkit/commonObservations/testSupport/sync';
import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

test('a fresh Settings mount reads the later explicit authorization failure instead of older shared success', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const repository = new MemoryObservationRepository();
  try {
    await repository.transaction(writer =>
      writer.putSyncCheckpoint({
        key: healthKitAutoSyncCheckpointKey('steps'),
        value: 'requested',
        updatedAt: observedAt,
      }),
    );
    const options = {
      repository,
      now: () => observedAt,
      healthKit: {
        ...healthKit([]),
        querySampleChanges: jest.fn(async () => page({ cursor: 'steps' })),
      },
    };
    await expect(runHealthKitAutoSync(options)).resolves.toMatchObject({
      status: 'complete',
    });
    await expect(
      requestAndRefreshHealthKitAutoSync(['steps'], {
        ...options,
        healthKit: {
          ...options.healthKit,
          requestReadAuthorizations: async () => {
            throw new Error('Synthetic permission service error');
          },
        },
      }),
    ).resolves.toMatchObject({ status: 'retryable', attemptedFeatures: [] });
    expect(options.healthKit.querySampleChanges).toHaveBeenCalledTimes(1);
    const loadStatus = jest.fn(() => loadHealthKitAutoSyncStatus(repository));
    await render(
      <SettingsSyncStatusRoute
        embedded
        loadSelection={async () => ['steps']}
        loadStatus={loadStatus}
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          requestAccess: async () => null,
          refresh: async () => {},
        }}
      />,
    );
    expect(
      await screen.findByText(/^마지막 동기화 중 문제가 있었어요/),
    ).toBeTruthy();
    expect(
      screen.getByTestId('settings-sync-status-message'),
    ).not.toHaveTextContent(/^동기화 완료$/);
    expect(loadStatus).toHaveBeenCalledTimes(1);
    await act(async () => {
      expect((await runHealthKitAutoSync(options)).status).toBe('complete');
    });
    await waitFor(() =>
      expect(
        screen.getByTestId('settings-sync-status-message'),
      ).toHaveTextContent(/^동기화 완료$/),
    );
    expect(options.healthKit.querySampleChanges).toHaveBeenCalledTimes(2);
  } finally {
    AppState.currentState = phase;
  }
});

test('pre-run failure after an observed old owner retires reads only its own checkpoint once', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const repository = new MemoryObservationRepository();
  const start = deferred<undefined>();
  const resume = deferred<undefined>();
  const entered = deferred<undefined>();
  let oldOwner = true;
  const oldRun = createHealthKitSyncProgressPublisher(() => oldOwner);
  const query = jest.fn();
  const loadStatus = jest.fn(() => loadHealthKitAutoSyncStatus(repository));
  try {
    await render(
      <SettingsSyncStatusRoute
        embedded
        loadSelection={async () => ['steps']}
        loadStatus={loadStatus}
        retrySync={async () => {
          await start.promise;
          const result = await requestAndRefreshHealthKitAutoSync(['steps'], {
            repository,
            now: () => observedAt,
            progressOwnerCurrent: () => true,
            healthKit: {
              querySampleChanges: query,
              requestReadAuthorizations: async () => {
                entered.resolve(undefined);
                await resume.promise;
                throw new Error('Synthetic authorization failure');
              },
            },
          });
          return result.status === 'selection_save_failed'
            ? { status: 'retryable', attemptedFeatures: [] }
            : result;
        }}
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          requestAccess: async () => null,
          refresh: async () => {},
        }}
      />,
    );
    await act(async () => {
      fireEvent.press(await screen.findByTestId('settings-sync-retry'));
    });
    await act(async () => {
      oldRun({ type: 'runStarted' });
    });
    await act(async () => {
      start.resolve(undefined);
      await entered.promise;
    });
    oldOwner = false;
    await act(async () => {
      resume.resolve(undefined);
    });
    expect(
      await screen.findByText(/^마지막 동기화 중 문제가 있었어요/),
    ).toBeTruthy();
    expect(loadStatus).toHaveBeenCalledTimes(2);
    expect(query).not.toHaveBeenCalled();
  } finally {
    start.resolve(undefined);
    resume.resolve(undefined);
    AppState.currentState = phase;
  }
});
