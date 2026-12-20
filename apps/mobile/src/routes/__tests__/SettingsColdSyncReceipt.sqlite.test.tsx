import '../testSupport/activeSettingsSyncProtection';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { AppState } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { emptyCalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import {
  loadHealthKitAutoSyncSelection,
  loadHealthKitAutoSyncStatus,
  saveHealthKitAutoSyncSelection,
  saveHealthKitAutoSyncStatus,
} from '../../healthkit/autoSyncCheckpoint';
import { page } from '../../healthkit/commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../../healthkit/sampleChangesCheckpoint';
import type { HealthKitSampleChangesQuery } from '../../healthkit/types';
import { formatDateTime, t } from '../../i18n';
import { SettingsSyncStatusRoute } from '../SettingsSyncStatusRoute';

test('a full automatic run settling in one render batch replaces the prior durable timestamp', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const oldTime = '2035-01-01T00:00:00.000Z';
  const newTime = '2035-02-01T00:00:00.000Z';
  const selected = [
    'heartRate',
    'restingHeartRate',
    'walkingHeartRateAverage',
    'steps',
    'bodyMass',
  ] as const;
  const bad = selected.slice(0, 4);
  const requestAccess = jest.fn(async () => null);
  const refresh = jest.fn(async () => undefined);
  try {
    await prepareBorrowedDatabase(f.database);
    const repository = createRecordRepository(f.database);
    await saveHealthKitAutoSyncSelection(repository, selected, () => oldTime);
    await saveHealthKitAutoSyncStatus(repository, 'complete', () => oldTime);
    await repository.transaction(async writer => {
      for (const feature of selected) {
        await writer.putSyncCheckpoint({
          key: healthKitSampleChangesCheckpointKey(feature, feature),
          value: feature + '-prior',
          updatedAt: oldTime,
        });
      }
    });
    const loadStatus = jest.fn(() => loadHealthKitAutoSyncStatus(repository));
    const querySampleChanges = jest.fn(
      async (query: HealthKitSampleChangesQuery) =>
        bad.some(feature => feature === query.feature)
          ? ({
              availability: 'unavailable',
              status: 'notRun',
              readAuthorization: 'notObservable',
            } as const)
          : page({ cursor: 'bodyMass-next' }),
    );
    await render(
      <SettingsSyncStatusRoute
        embedded
        loadSelection={() => loadHealthKitAutoSyncSelection(repository)}
        loadStatus={loadStatus}
        calendarSync={{
          ...emptyCalendarAutoSyncState,
          access: 'fullAccess',
          updatedAt: oldTime,
          refresh,
          requestAccess,
        }}
      />,
    );
    const timestamp = () =>
      screen.getByTestId('settings-sync-status-updated-at');
    expect(
      await screen.findByTestId('settings-sync-status-message'),
    ).toHaveTextContent(t('settings.syncStatus.healthFooterComplete'));
    expect(timestamp()).toHaveTextContent(
      new RegExp(formatDateTime(new Date(oldTime))),
    );
    await act(async () => {
      await expect(
        runPreviouslyRequestedHealthKit(
          {
            repository,
            healthKit: { querySampleChanges },
            now: () => newTime,
          },
          'automatic',
        ),
      ).resolves.toEqual({
        status: 'retryable',
        attemptedFeatures: [...selected],
      });
    });
    expect(await loadHealthKitAutoSyncStatus(repository)).toEqual({
      status: 'retryable',
      updatedAt: newTime,
    });
    for (const feature of bad)
      expect(
        screen.getByTestId('settings-sync-category-' + feature + '-status'),
      ).toHaveProp(
        'accessibilityLabel',
        expect.stringContaining('다시 시도 필요'),
      );
    expect(screen.getByLabelText('캘린더, 완료')).toBeTruthy();
    expect(
      screen.getByTestId('settings-sync-category-bodyMass-status'),
    ).toHaveProp('accessibilityLabel', expect.stringContaining('변경 없음'));
    expect(
      querySampleChanges.mock.calls.map(([query]) => [
        query.feature,
        query.cursor,
      ]),
    ).toEqual(selected.map(feature => [feature, feature + '-prior']));
    expect(
      (
        await repository.getSyncCheckpoint(
          healthKitSampleChangesCheckpointKey('heartRate', 'heartRate'),
        )
      )?.value,
    ).toBe('heartRate-prior');
    expect(
      (
        await repository.getSyncCheckpoint(
          healthKitSampleChangesCheckpointKey('bodyMass', 'bodyMass'),
        )
      )?.value,
    ).toBe('bodyMass-next');
    expect(requestAccess).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(loadStatus).toHaveBeenCalledTimes(2);
    expect(timestamp()).toHaveTextContent(
      new RegExp(formatDateTime(new Date(newTime))),
    );
  } finally {
    AppState.currentState = phase;
    f.close();
  }
});
