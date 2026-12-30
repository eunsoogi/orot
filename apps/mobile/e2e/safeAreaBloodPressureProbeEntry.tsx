import { AppRegistry } from 'react-native';
import { name as appName } from '../app.json';
import App from '../App';
import { safeAreaBloodPressureObservations } from './safeAreaBloodPressureFixture';

async function loadSyntheticObservations() {
  return safeAreaBloodPressureObservations(new Date());
}

function SafeAreaBloodPressureProbeEntry() {
  // Injected callbacks keep the geometry probe independent of HealthKit and app storage.
  return <App loadBloodPressureObservations={loadSyntheticObservations} />;
}

AppRegistry.registerComponent(appName, () => SafeAreaBloodPressureProbeEntry);
