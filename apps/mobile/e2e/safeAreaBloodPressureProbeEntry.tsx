import { AppRegistry } from 'react-native';
import { name as appName } from '../app.json';
import App from '../App';
import { mapBloodPressureCorrelation } from '../src/healthkit/bloodPressure/mapper';
import { correlationAt } from '../src/healthkit/bloodPressure/testSupport';
import type { BloodPressureObservation } from '../src/healthkit/bloodPressure/types';

const sourceName = 'Synthetic Safe Area fixture';
const sourceIdentifier = 'com.example.orot.safe-area-fixture';

/**
 * A long list forces the real App route to exercise its own scroller. Readings
 * are one minute apart up to the minute before `now`. The detail shows the last
 * month, so fixed dates leave the list empty later. It also drops readings after
 * the moment it opened, which is slightly before this fixture is read.
 */
function syntheticObservations(now: Date): readonly BloodPressureObservation[] {
  const ingestedAt = now.toISOString();
  return Array.from({ length: 12 }, (_, index) => {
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

async function loadSyntheticObservations() {
  return syntheticObservations(new Date());
}

function SafeAreaBloodPressureProbeEntry() {
  // Injected callbacks keep the geometry probe independent of HealthKit and app storage.
  return <App loadBloodPressureObservations={loadSyntheticObservations} />;
}

AppRegistry.registerComponent(appName, () => SafeAreaBloodPressureProbeEntry);
