import { mapBloodPressureCorrelation } from '../src/healthkit/bloodPressure/mapper';
import { correlationAt } from '../src/healthkit/bloodPressure/testSupport';
import type { BloodPressureObservation } from '../src/healthkit/bloodPressure/types';

const sourceName = 'Synthetic Safe Area fixture';
const sourceIdentifier = 'com.example.orot.safe-area-fixture';
const readingCount = 12;

/**
 * A long list forces the real App route to exercise its own scroller. Readings
 * are one minute apart up to the minute before `now`. The detail shows the last
 * month, so fixed dates leave the list empty later. It also drops readings after
 * the moment it opened, which is slightly before this fixture is read.
 */
export function safeAreaBloodPressureObservations(
  now: Date,
): readonly BloodPressureObservation[] {
  const ingestedAt = now.toISOString();
  return Array.from({ length: readingCount }, (_, index) => {
    const snapshot = correlationAt(
      `safe-area-blood-pressure-${index}`,
      new Date(now.getTime() - (index + 1) * 60_000).toISOString(),
    );
    return mapBloodPressureCorrelation(
      {
        ...snapshot,
        sourceName,
        sourceIdentifier,
        components: snapshot.components?.map(component => ({
          ...component,
          sourceName,
          sourceIdentifier,
        })),
      },
      ingestedAt,
    ).observations;
  }).flat();
}
