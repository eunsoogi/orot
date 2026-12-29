import { useRef, useState } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
import {
  SettingsConsentReadServicesContext,
  type SettingsConsentReadServices,
} from '../src/agent/execution/SettingsConsentReadServices';
import {
  publicSearchSettingsPermissions,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from '../src/agent/execution/settingsConsentCatalog';
import type { SettingsConsentGrant } from '../src/agent/execution/settingsConsentGrant';
import { useInferenceConsent } from '../src/agent/execution/useInferenceConsent';
import { createPublicWebEvidence } from '../src/aiFeatures/integration/publicWebEvidence';
import { runDefaultPublicSearch } from '../src/aiFeatures/integration/defaultPublicSearch';
import { t } from '../src/i18n';
import type { ProviderSelectionOption } from '../src/providers/selection/types';

const recipient = 'Synthetic public search';

/** Only the settings owner and its saved grant are synthetic; the production authorization still decides every search. */
function createSyntheticSettings(option: ProviderSelectionOption) {
  let grant: SettingsConsentGrant | null = null;
  const identity = {
    providerId: option.provider.id,
    modelId: option.modelId,
    recipient: t('externalMedicalEvidence.publicSearchRecipient', {
      recipient,
    }),
    authorityGeneration: 'synthetic-generation',
    credentialEpoch: 'synthetic-credential',
  };
  const services: SettingsConsentReadServices = {
    resolveOwner: async () => ({
      slot: 'conversation',
      domain: 'public-web',
      identity,
      isCurrent: () => true,
    }),
    readGrant: async () => grant,
    overseasTransferSelected: async () => true,
  };
  return {
    services,
    saveGrant() {
      grant = {
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity,
        permissions: [publicSearchSettingsPermissions.web],
      };
    },
  };
}

/** Drives the real search and settings-consent boundary with a synthetic network response. */
export function PublicSearchConsentProbe({
  option,
}: {
  option: ProviderSelectionOption;
}) {
  const [settings] = useState(() => createSyntheticSettings(option));
  return (
    <SettingsConsentReadServicesContext.Provider value={settings.services}>
      <PublicSearchControls option={option} saveGrant={settings.saveGrant} />
    </SettingsConsentReadServicesContext.Provider>
  );
}

function PublicSearchControls({
  option,
  saveGrant,
}: {
  option: ProviderSelectionOption;
  saveGrant: () => void;
}) {
  const { consent, disclosureSheet } = useInferenceConsent();
  // Count real provider dispatches so the UI test can prove that a refused search sent nothing.
  const sends = useRef(0);
  const [status, setStatus] = useState('idle · provider sends: 0');
  const report = (value: string) =>
    setStatus(`${value} · provider sends: ${sends.current}`);
  const provider = {
    ...option.provider,
    searchPublicWeb: async () => {
      sends.current += 1;
      return providerSuccess({
        text: 'Synthetic public explanation.',
        callCount: 1,
        citations: [
          { title: 'Synthetic source', url: 'https://example.org/source' },
        ],
      });
    },
  };
  const web = createPublicWebEvidence({
    selected: {
      status: 'ready',
      selection: { providerId: provider.id, modelId: option.modelId },
      option,
      provider,
      modelId: option.modelId,
      recipient,
      remoteProcessing: true,
    },
    consent,
  });
  function start() {
    runDefaultPublicSearch({
      tool: web?.tool,
      operationRunId: 'native-public-search-consent',
      request: 'blood pressure',
      signal: new AbortController().signal,
    }).then(result => report(result.status));
  }
  return (
    <View style={styles.container}>
      <Button
        testID="public-search-probe-start"
        title="Search"
        onPress={start}
      />
      <Button
        testID="public-search-probe-grant"
        title="Save grant"
        onPress={() => {
          saveGrant();
          report('granted');
        }}
      />
      <Text testID="public-search-probe-status">{status}</Text>
      {disclosureSheet}
    </View>
  );
}

// Keep the synthetic action within the visible content area, away from system chrome.
const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center' },
});
