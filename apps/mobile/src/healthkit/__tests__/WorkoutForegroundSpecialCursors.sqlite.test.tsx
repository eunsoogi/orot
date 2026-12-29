import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { deviceTimeZone } from '../../i18n/civilTime';
import { HealthRecordsWorkoutMonthHeartRate } from '../HealthRecordsWorkoutMonthHeartRate';
import { healthKitAutoSyncStatusCheckpointKey } from '../autoSyncCheckpoint';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import { openReturnedWorkoutSync } from '../testSupport/returnedWorkoutSyncFixture';
import { healthKit, page } from '../commonObservations/testSupport/sync';
import { BLOOD_PRESSURE_CHECKPOINT_KEY } from '../bloodPressure/importChanges';
import { SLEEP_SAMPLE_CHECKPOINT_KEY } from '../sleep/importer';
import { DOSE_EVENT_CHECKPOINT_KEY } from '../medications/syncTypes';
const identified = {
  bloodPressure: BLOOD_PRESSURE_CHECKPOINT_KEY,
  sleep: SLEEP_SAMPLE_CHECKPOINT_KEY,
  medications: DOSE_EVENT_CHECKPOINT_KEY,
} as const;
const features = ['bloodPressure', 'sleep', 'medications'] as const;
const cases = features.flatMap(feature =>
  [false, true].map(unchanged => [feature, unchanged] as const),
);

test.each(cases)(
  'Records foreground %s metadata path (already current: %s)',
  async (feature, unchanged) => {
    const { lane, repository, to, leaveAndReturn, close } =
      await openReturnedWorkoutSync(feature);
    const value = () => screen.queryByLabelText(/120 BPM/);
    try {
      if (unchanged)
        await repository.putSyncCheckpoint({
          key: identified[feature],
          value: 'prior-anchor',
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
                ...healthKit([
                  page({
                    cursor: unchanged ? 'prior-anchor' : 'new-anchor',
                  }),
                ]),
                ...(feature === 'medications'
                  ? {
                      queryMedicationDefinitions: jest.fn(async () => ({
                        availability: 'available' as const,
                        status: 'completed' as const,
                        readAuthorization: 'notObservable' as const,
                        medications: [],
                        completeSnapshot: true,
                      })),
                    }
                  : {}),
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
        await repository.getSyncCheckpoint(identified[feature]),
      ).toMatchObject({
        value: unchanged ? 'prior-anchor' : 'new-anchor',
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
