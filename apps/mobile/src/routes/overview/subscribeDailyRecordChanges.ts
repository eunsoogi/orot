import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { subscribeExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import { subscribeRecordsObservationCommit } from '../../healthkit/recordsObservationChanges';
import { subscribeHealthKitSyncProgress } from '../../healthkit/syncProgress';
import {
  subscribeRecentSourceSaved,
  subscribeTranscriptSaved,
} from '../../storage/recentSourceEvents';

/** Every committed write that can change which day has a record the Daily Report reads. `added`
 * means that records were only added; `changed` can also mean fewer or moved
 * records. Deletions are not here: they already reread the card. */
export function subscribeDailyRecordChanges(
  added: () => void,
  changed: () => void,
) {
  const stops = [
    // Imported documents and recordings. An edited exam date sends it too and
    // can move the only record of the day away.
    subscribeRecentSourceSaved(changed),
    subscribeTranscriptSaved(added),
    // Every HealthKit observation page, also those of an automatic sync.
    subscribeRecordsObservationCommit(added),
    // Doses are the only HealthKit records without an observation commit.
    subscribeHealthKitSyncProgress((_progress, event) => {
      if (
        event.type === 'featureSettled' &&
        event.feature === 'medications' &&
        event.outcome !== 'noChange'
      )
        added();
    }),
    subscribeAppointmentChanges(changed),
    subscribeExplicitHealthDataRefresh(changed),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
