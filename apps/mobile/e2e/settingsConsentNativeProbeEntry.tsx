import {
  NativeCanonicalQueueFixtureControls,
  type CanonicalQueueFixture,
} from './NativeCanonicalQueueFixtureControls';
import { createCanonicalSettingsConsentFixture } from './settingsConsentCanonicalHealthFixture';
import '../src/agent/polyfills';
import { SettingsConsentBoundaryEntry } from './SettingsConsentBoundaryEntry';
import { useEffect, useState } from 'react';
import { AppRegistry, NativeModules, StyleSheet, Text } from 'react-native';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
} from '../src/navigation/MeasuredNavigationSurface';
import { name as appName } from '../app.json';
import {
  openSettingsConsentNativeStore,
  consentFixtureIdentity,
} from './settingsConsentNativeStore';
import { createSettingsConsentUiServices } from './settingsConsentUiServices';
import {
  productionSettingsConsentReadServices,
  SettingsConsentReadServicesContext,
} from '../src/agent/execution/SettingsConsentReadServices';
import { SettingsConsentNativeProbe } from './SettingsConsentNativeProbe';

// The app's own row is not opened here: the synthetic person selected it.
const reads = {
  ...productionSettingsConsentReadServices,
  overseasTransferSelected: async () => true,
};

/** No normal App or credential singleton is started by this explicit test-only route. */
function SettingsConsentNativeEntry({
  canonical = false,
}: {
  canonical?: boolean;
}) {
  const [queue, setQueue] = useState<CanonicalQueueFixture | null>(null);
  const [input, setInput] = useState<ReturnType<
    typeof createSettingsConsentUiServices
  > | null>(null);
  const [status, setStatus] = useState('preparing-synthetic-settings');
  useEffect(() => {
    let current = true;
    let close: (() => void) | undefined;
    const prepare = async () => {
      const manager = NativeModules.SettingsManager;
      const launch =
        manager?.settings ?? manager?.getConstants?.().settings ?? {};
      if (
        launch.OROT_TEST_SCENARIO !== 'settings-provider-layout' ||
        launch.OROT_SETTINGS_CONSENT !== 'synthetic' ||
        !NativeModules.OrotTestControl
      )
        throw new Error('Explicit native synthetic settings route required');
      if (
        canonical &&
        (launch.OROT_SETTINGS_CONSENT_BOUNDARIES !== 'synthetic' ||
          launch.OROT_SETTINGS_CONSENT_CANONICAL_QUEUE !== 'synthetic' ||
          typeof NativeModules.VoiceRealtimeModule
            ?.settingsConsentCanonicalQueueProbe !== 'function')
      )
        throw new Error('Explicit synthetic queue fixture required');
      const identifier = consentFixtureIdentity(
        launch.OROT_SETTINGS_CONSENT_FIXTURE,
      );
      const phase = launch.OROT_SETTINGS_CONSENT_PHASE;
      if (!['create', 'reopen', 'cleanup'].includes(phase))
        throw new Error('Unknown synthetic route phase');
      const store = await openSettingsConsentNativeStore(
        identifier,
        phase === 'create',
      );
      if (phase === 'cleanup') {
        await store.remove();
        if (current) setStatus('synthetic-cleanup-complete');
        return;
      }
      close = () => store.close();
      if (!current) {
        close();
        return;
      }
      setInput(createSettingsConsentUiServices(store));
      if (canonical)
        setQueue({
          identifier,
          coordinator: createCanonicalSettingsConsentFixture({
            database: store.database,
            native: store,
          }),
          owner: () => current,
        });
    };
    prepare().catch(() => {
      if (current) setStatus('synthetic-preparation-failed');
    });
    return () => {
      current = false;
      close?.();
    };
  }, [canonical]);
  return (
    <MeasuredLocalLayout>
      <MeasuredSurfaceContent style={styles.root}>
        {queue ? <NativeCanonicalQueueFixtureControls fixture={queue} /> : null}
        {input ? (
          <SettingsConsentReadServicesContext.Provider value={reads}>
            <SettingsConsentNativeProbe input={input} />
          </SettingsConsentReadServicesContext.Provider>
        ) : (
          <Text testID="settings-consent-native-setup">{status}</Text>
        )}
      </MeasuredSurfaceContent>
    </MeasuredLocalLayout>
  );
}
const styles = StyleSheet.create({ root: { flex: 1 } });
AppRegistry.registerComponent(appName, () => {
  const manager = NativeModules.SettingsManager;
  const launch = manager?.settings ?? manager?.getConstants?.().settings ?? {};
  if (
    Object.prototype.hasOwnProperty.call(
      launch,
      'OROT_SETTINGS_CONSENT_CANONICAL_QUEUE',
    )
  )
    return () => <SettingsConsentNativeEntry canonical />;
  // Presence, not truthiness: malformed boundary opt-in cannot enter the normal fixture.
  return Object.prototype.hasOwnProperty.call(
    launch,
    'OROT_SETTINGS_CONSENT_BOUNDARIES',
  )
    ? SettingsConsentBoundaryEntry
    : SettingsConsentNativeEntry;
});
