import { useEffect, useRef, useState } from 'react';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import type { ProviderSelectionOption } from './types';

type LoadOptions = (account?: {
  readonly connected: boolean;
  readonly revision: number;
}) => Promise<ProviderSelectionOption[]>;

/** The Menu and Conversation routes share account-owned catalog discovery,
 * while each loader returns only options implementing its actual input port. */
export function useOpenAiResponsesCatalog(
  enabledForRoute: boolean,
  hasTransport: () => boolean,
  loadOptions: LoadOptions,
) {
  const [version, setVersion] = useState(0);
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [catalog, setCatalog] = useState<readonly ProviderSelectionOption[]>(
    [],
  );
  const running = useRef<AbortController | null>(null);
  const enabled = enabledForRoute && hasTransport();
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
        const items = await loadOptions(account);
        if (live && current()) setCatalog(items);
      } catch {
        if (live && current()) setCatalog([]);
      }
    }
    loadCatalog(witness).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled, loadOptions, version]);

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
      const items = await loadOptions();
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
  return { enabled, connected, refreshing, catalog, refresh };
}
