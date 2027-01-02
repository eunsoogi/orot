import { AppRegistry, StyleSheet } from 'react-native';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
} from '../src/navigation/MeasuredNavigationSurface';
import { name as appName } from '../app.json';
import { ClassificationReaderGeometryProbe } from './ClassificationReaderGeometryProbe';
import {
  NavigationMotionContext,
  useNavigationReduceMotion,
} from '../src/navigation/NavigationMotionContext';

/** The router admits this no-store fixture only under the explicit test bridge opt-in. */
function ClassificationReaderGeometryEntry() {
  const reduceMotion = useNavigationReduceMotion();
  return (
    <NavigationMotionContext.Provider value={reduceMotion}>
      <MeasuredLocalLayout>
        <MeasuredSurfaceContent style={styles.fill}>
          <ClassificationReaderGeometryProbe />
        </MeasuredSurfaceContent>
      </MeasuredLocalLayout>
    </NavigationMotionContext.Provider>
  );
}
const styles = StyleSheet.create({ fill: { flex: 1 } });
AppRegistry.registerComponent(appName, () => ClassificationReaderGeometryEntry);
