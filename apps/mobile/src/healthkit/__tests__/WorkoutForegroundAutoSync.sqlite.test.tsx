import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { pairRows } from '../../../test-support/pairRows';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { OverviewMetrics } from '../../routes/overview/OverviewMetrics';
import { saveOverviewMetricSelection } from '../../routes/overview/metricSelection';
import { deviceTimeZone } from '../../i18n/civilTime';
import { HealthRecordsWorkoutMonthHeartRate } from '../HealthRecordsWorkoutMonthHeartRate';
import { healthKitAutoSyncStatusCheckpointKey } from '../autoSyncCheckpoint';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import { openReturnedWorkoutSync } from '../testSupport/returnedWorkoutSyncFixture';
import { healthKit, page } from '../commonObservations/testSupport/sync';
import { commonObservationFeatures } from '../commonObservations/types';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
const cases = pairRows(
  ['Records', 'Overview'] as const,
  commonObservationFeatures,
);

test.each(cases)(
  '%s retains the workout value during an explicit empty anchored sync after return for %s',
  async (surface, feature) => {
    const { lane, repository, to, leaveAndReturn, close } =
      await openReturnedWorkoutSync(feature);
    const value = () => screen.queryByLabelText(/120 BPM/);
    try {
      await saveOverviewMetricSelection(lane.repository, ['heartRate']);
      const view = await render(
        surface === 'Overview' ? (
          <OverviewMetrics />
        ) : (
          <HealthRecordsWorkoutMonthHeartRate
            timeZone={deviceTimeZone()}
            window={{
              fromInclusive: new Date(to - 30 * 86400_000).toISOString(),
              toInclusive: new Date(to).toISOString(),
            }}
          />
        ),
      );
      await waitFor(() => expect(value()).toBeTruthy());
      await act(async () => {
        leaveAndReturn();
        expect(
          await runPreviouslyRequestedHealthKit(
            {
              repository,
              healthKit: healthKit([page({ cursor: 'new-anchor' })]),
              now: () => new Date(to + 1).toISOString(),
            },
            'manual',
          ),
        ).toMatchObject({ status: 'complete' });
      });
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(value()).toBeTruthy();
      expect(
        await repository.getSyncCheckpoint(
          healthKitSampleChangesCheckpointKey(feature, feature),
        ),
      ).toMatchObject({ value: 'new-anchor' });
      expect(
        await repository.getSyncCheckpoint(
          healthKitAutoSyncStatusCheckpointKey,
        ),
      ).toMatchObject({
        value: 'complete',
        updatedAt: new Date(to + 1).toISOString(),
      });
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      close();
    }
  },
);
