import '../src/agent/polyfills';
import { AppRegistry, StyleSheet } from 'react-native';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
} from '../src/navigation/MeasuredNavigationSurface';
import { name as appName } from '../app.json';
import { ProviderSelectionProbe } from './providerSelectionProbe';

const styles = StyleSheet.create({ root: { flex: 1 } });

/** Synthetic lifecycle controls must remain below the real status bar, just as the other native capability fixtures do. */
function ProviderSelectionTestRoot() {
  return (
    <MeasuredLocalLayout>
      <MeasuredSurfaceContent style={styles.root}>
        <ProviderSelectionProbe />
      </MeasuredSurfaceContent>
    </MeasuredLocalLayout>
  );
}

AppRegistry.registerComponent(appName, () => ProviderSelectionTestRoot);
