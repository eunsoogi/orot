import { useIsFocused } from '@react-navigation/native';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { FeatureDietModelPanel } from './FeatureDietModelPanel';
import { FeatureCatalogRefreshButton } from './SettingsFeatureCatalogAction';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import {
  hasMenuResponsesTransport,
  loadMenuResponsesOptions,
} from '../openAiResponses/openAiResponsesMenuAdapter';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import type { ProviderSelectionOption } from './types';

const responsesFamily = {
  id: OPENAI_RESPONSES_PROVIDER_ID,
  label: 'OpenAI API - Responses',
};

export function FeatureMenuModelPanel(
  props: Omit<ComponentProps<typeof FeatureDietModelPanel>, 'kind' | 'extras'>,
) {
  const focused = useIsFocused();
  const [version, setVersion] = useState(0);
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [catalog, setCatalog] = useState<readonly ProviderSelectionOption[]>(
    [],
  );
  const running = useRef<AbortController | null>(null);
  const enabled = focused && hasMenuResponsesTransport();
  useEffect(() => {
    if (!enabled) return;
    const invalidate = () => {
      running.current?.abort();
      running.current = null;
      setCatalog([]);
      setConnected(false);
      setRefreshing(false);
    };
    const unsubscribe = apiCredentialMutation.subscribe(invalidate, () =>
      setVersion(current => current + 1),
    );
    return () => {
      unsubscribe();
      invalidate();
    };
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    const witness = apiCredentialMutation.capture();
    if (!witness) return;
    let live = true;
    async function loadCatalog(current: () => boolean) {
      try {
        const account = await voiceSettingsStore.accountStatus();
        if (!live || !current()) return;
        setConnected(account.connected);
        const items = await loadMenuResponsesOptions(account);
        if (live && current()) setCatalog(items);
      } catch {
        if (live && current()) setCatalog([]);
      }
    }
    loadCatalog(witness).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled, version]);

  const refresh = async () => {
    if (!enabled || !connected || running.current) return;
    const witness = apiCredentialMutation.capture();
    if (!witness) return;
    const controller = new AbortController();
    running.current = controller;
    setRefreshing(true);
    try {
      await voiceSettingsStore.refreshMenuResponsesCatalog(
        controller.signal,
        () => running.current === controller && witness(),
      );
      const items = await loadMenuResponsesOptions();
      if (running.current === controller && witness()) setCatalog(items);
    } catch {
      // Keep last successfully discovered same-account catalog, not a mixed result.
    } finally {
      if (running.current === controller) {
        running.current = null;
        setRefreshing(false);
      }
    }
  };
  const options = useMemo(
    () => (enabled ? [...props.options, ...catalog] : props.options),
    [enabled, props.options, catalog],
  );
  return (
    <FeatureDietModelPanel
      {...props}
      options={options}
      kind="menu"
      extras={
        enabled && connected
          ? {
              extraFamily: responsesFamily,
              extraCatalogAction: (
                <FeatureCatalogRefreshButton
                  provider={responsesFamily.label}
                  busy={refreshing}
                  disabled={props.section.disabled}
                  onRefresh={refresh}
                  testID="menu-responses-model-refresh"
                />
              ),
            }
          : undefined
      }
    />
  );
}
