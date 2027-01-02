import '../src/agent/polyfills';
import { useEffect, useState } from 'react';
import { AppRegistry, Text } from 'react-native';
import { name as appName } from '../app.json';
import InferenceDisclosureSheet from '../src/agent/execution/InferenceDisclosureSheet';
import type { SettingsDisclosureSummary } from '../src/agent/execution/settingsDisclosureSummary';
import {
  literatureConsent,
  tallestConsent,
  voiceToolsConsent,
} from '../src/agent/execution/testSupport/tallestConsent';
import { createNavigationController } from '../src/navigation';
import { useNavigationGeometry } from '../src/navigation/NavigationGeometryProvider';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { createNavigationRootTabs } from '../src/navigation/rootTabs';
import { inferenceConsentReceipts } from '../src/storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../src/storage/unifiedConsentChoices';

type Settings = Readonly<Record<string, unknown>>;

const consents: Record<string, () => Promise<SettingsDisclosureSummary>> = {
  'all-groups': async () => tallestConsent(false),
  'all-groups-with-vendor': async () => tallestConsent(true),
  'voice-tools': () => voiceToolsConsent(),
  literature: async () => literatureConsent(),
};

const tabs = createNavigationRootTabs('settings', () => {});

/** The production consent over an empty page of the app shell, whose mounted navigation
 * gives the close control its place. A decision only closes the consent. */
export function ExternalConsentProbe({ settings }: { settings: Settings }) {
  const build = consents[String(settings.OROT_EXTERNAL_CONSENT)];
  if (!build) throw new Error('Unsupported external consent scenario');
  const [controller] = useState(() => createNavigationController('root'));
  return (
    <NavigationRouteAdapter
      compactChrome
      controller={controller}
      rootTabs={tabs}
    >
      {() => <ProbedConsent build={build} />}
    </NavigationRouteAdapter>
  );
}

function ProbedConsent({ build }: { build: (typeof consents)[string] }) {
  const [summary, setSummary] = useState<SettingsDisclosureSummary>();
  useEffect(() => {
    build().then(setSummary);
  }, [build]);
  // A person opens the consent from a page that is already laid out.
  const laidOut = Boolean(useNavigationGeometry()?.navigationFrame);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (laidOut) setReady(true);
  }, [laidOut]);
  return summary && ready ? (
    <InferenceDisclosureSheet
      summary={summary}
      onDecision={() => setSummary(undefined)}
    />
  ) : null;
}

/** Stores both consents of a synthetic person, for the settings of the next launch. The
 * receipt belongs to no account, model or scope, so it lets nothing be sent. */
export function StoredConsents() {
  const [stored, setStored] = useState(false);
  useEffect(() => {
    inferenceConsentReceipts
      .save('0'.repeat(64), () => true)
      .then(() => unifiedConsentChoicesStore.choose({ overseasTransfer: true }))
      .then(() => setStored(true));
  }, []);
  return stored ? <Text testID="external-consent-stored">stored</Text> : null;
}

export function registerExternalConsentProbe(settings: Settings) {
  AppRegistry.registerComponent(appName, () =>
    settings.OROT_EXTERNAL_CONSENT === 'stored-consents'
      ? StoredConsents
      : () => <ExternalConsentProbe settings={settings} />,
  );
}
