import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { deviceTimeZone } from '../../i18n/civilTime';
import { HealthRecordsWorkoutMonthHeartRate } from '../HealthRecordsWorkoutMonthHeartRate';
import { healthKitAutoSyncStatusCheckpointKey } from '../autoSyncCheckpoint';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import { openReturnedWorkoutSync } from '../testSupport/returnedWorkoutSyncFixture';
import { healthKit, page } from '../commonObservations/testSupport/sync';
import { derivedInspectionCheckpointKey } from '../automaticHealthMetadataKeys';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
const features = ['restingHeartRate', 'walkingHeartRateAverage'] as const;
const cases = features.flatMap(feature =>
  [false, true].map(unchanged => [feature, unchanged] as const),
);

test.each(cases)(
  'Records retains workout read on empty %s inspection (already current: %s)',
  async (feature, unchanged) => {
    const { lane, repository, to, leaveAndReturn, close } =
      await openReturnedWorkoutSync(feature);
    const value = () => screen.queryByLabelText(/120 BPM/);
    try {
      await repository.putSyncCheckpoint({
        key: healthKitSampleChangesCheckpointKey(feature, feature),
        value: 'prior-anchor',
        updatedAt: new Date(to).toISOString(),
      });
      if (unchanged)
        await repository.putSyncCheckpoint({
          key: derivedInspectionCheckpointKey(feature),
          value: 'attempted',
          updatedAt: new Date(to).toISOString(),
        });
      const view = await render(
        <HealthRecordsWorkoutMonthHeartRate
          timeZone={deviceTimeZone()}
          window={{
            fromInclusive: new Date(to - 30 * 86400_000).toISOString(),
            toInclusive: new Date(to).toISOString(),
          }}
        />,
      );
      await waitFor(() => expect(value()).toBeTruthy());
      await act(async () => {
        leaveAndReturn();
        expect(
          await runPreviouslyRequestedHealthKit(
            {
              repository,
              healthKit: {
                ...healthKit([page({ cursor: 'prior-anchor' })]),
                querySamples: jest.fn(async () => ({
                  availability: 'available' as const,
                  status: 'completed' as const,
                  readAuthorization: 'notObservable' as const,
                  samples: [],
                })),
              },
              now: () => new Date(to + 1).toISOString(),
            },
            'automatic',
          ),
        ).toMatchObject({ status: 'complete' });
      });
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(value()).toBeTruthy();
      expect(
        await repository.getSyncCheckpoint(
          derivedInspectionCheckpointKey(feature),
        ),
      ).toMatchObject({
        value: 'attempted',
        updatedAt: new Date(unchanged ? to : to + 1).toISOString(),
      });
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
