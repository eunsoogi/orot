import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AppRegistry, StyleSheet, Text, View } from 'react-native';
import App from '../App';
import { name as appName } from '../app.json';
import { t } from '../src/i18n';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../src/storage/secureDatabase';
import {
  overviewWidgetChoices,
  saveOverviewWidgetSelection,
} from '../src/routes/overview/metricSelection';
import { startRouteResponsivenessObservation } from './routeResponsivenessObservation';
import { seedRouteResponsiveness } from './routeResponsivenessSeed';
import { writeSyntheticWorkoutPage } from './routeResponsivenessWriter';

async function seed(everyWidget: boolean) {
  await seedRouteResponsiveness(
    await openLocalAgentMemoryDatabase(),
    new Date(),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  if (!(await appearanceStore.load()))
    await appearanceStore.save({ avatar: 'neutral', name: null });
  if (everyWidget)
    await saveOverviewWidgetSelection(
      await openLocalStorage(),
      overviewWidgetChoices,
    );
}

/** Mount the unchanged App and its real router after the synthetic rows commit. */
export function registerRouteResponsiveness(
  settings: Readonly<Record<string, unknown>>,
) {
  function RouteResponsivenessEntry() {
    const [state, setState] = useState<'loading' | 'ready' | 'failed'>(
      'loading',
    );
    const marker = useRef<ComponentRef<typeof Text>>(null);
    useEffect(() => {
      let stop: (() => void) | undefined;
      let mounted = true;
      // `FirstDisplayFilm` films a page that has every widget.
      seed(settings.OROT_TEST_FIRST_DISPLAY != null)
        .then(openLocalStorage)
        .then(repository => {
          if (!mounted) return;
          stop = startRouteResponsivenessObservation(
            settings,
            mark => {
              writeSyntheticWorkoutPage(repository, mark);
            },
            // Update only the native label, so a receipt never renders App.
            receipt =>
              marker.current?.setNativeProps({ accessibilityLabel: receipt }),
          );
          setState('ready');
        })
        .catch(() => setState('failed'));
      return () => {
        mounted = false;
        stop?.();
      };
    }, []);
    return state === 'ready' ? (
      <>
        <App />
        <View pointerEvents="none" style={styles.marker}>
          <Text
            ref={marker}
            accessible
            accessibilityLabel="{}"
            style={styles.markerText}
            testID="route-responsiveness-receipt"
          >
            {t('probe.layout.layoutObservation')}
          </Text>
        </View>
      </>
    ) : (
      <Text testID="route-responsiveness-seed">{state}</Text>
    );
  }
  AppRegistry.registerComponent(appName, () => RouteResponsivenessEntry);
}

const styles = StyleSheet.create({
  marker: { position: 'absolute', left: 0, top: 0 },
  markerText: { fontSize: 1 },
});
