import '../src/agent/polyfills';
import { useEffect, useState } from 'react';
import { AppRegistry } from 'react-native';
import { name as appName } from '../app.json';
import InferenceDisclosureSheet from '../src/agent/execution/InferenceDisclosureSheet';
import type { SettingsDisclosureSummary } from '../src/agent/execution/settingsDisclosureSummary';
import {
  literatureConsent,
  tallestConsent,
  voiceToolsConsent,
} from '../src/agent/execution/testSupport/tallestConsent';

type Settings = Readonly<Record<string, unknown>>;

const consents: Record<string, () => Promise<SettingsDisclosureSummary>> = {
  'all-groups': async () => tallestConsent(false),
  'all-groups-with-vendor': async () => tallestConsent(true),
  'voice-tools': () => voiceToolsConsent(),
  literature: async () => literatureConsent(),
};

/** The production consent over an empty app. A decision only closes it. */
export function ExternalConsentProbe({ settings }: { settings: Settings }) {
  const build = consents[String(settings.OROT_EXTERNAL_CONSENT)];
  if (!build) throw new Error('Unsupported external consent scenario');
  const [summary, setSummary] = useState<SettingsDisclosureSummary>();
  useEffect(() => {
    build().then(setSummary);
  }, [build]);
  return summary ? (
    <InferenceDisclosureSheet
      summary={summary}
      onDecision={() => setSummary(undefined)}
    />
  ) : null;
}

export function registerExternalConsentProbe(settings: Settings) {
  AppRegistry.registerComponent(appName, () => () => (
    <ExternalConsentProbe settings={settings} />
  ));
}
