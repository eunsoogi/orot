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
  const catalogVersion = useRef(0);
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
    const stopSettlement =
      voiceSettingsStore.subscribeOpenAiCatalogSettlement?.(settlement => {
        catalogVersion.current += 1;
        // Another feature may withdraw rows, not adopt on this picker's behalf.
        setCatalog(items =>
          items.filter(item => settlement.retains(item.modelId)),
        );
      });
    return () => {
      stopSettlement?.();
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
      const observedCatalogVersion = catalogVersion.current;
      try {
        const account = await voiceSettingsStore.accountStatus();
        if (!live || !current()) return;
        setConnected(account.connected);
        const items = await loadOptions(account);
        if (
          live &&
          current() &&
          catalogVersion.current === observedCatalogVersion
        )
          setCatalog(items);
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
      const observedCatalogVersion = catalogVersion.current;
      const items = await loadOptions();
      if (
        running.current === controller &&
        witness() &&
        catalogVersion.current === observedCatalogVersion
      )
        setCatalog(items);
    } catch {
      // Transient failure retains the last same-account catalog. Only an
      // accepted account snapshot or explicit denial withdraws its ready rows.
    } finally {
      if (running.current === controller) {
        running.current = null;
        setRefreshing(false);
      }
    }
  };
  return { enabled, connected, refreshing, catalog, refresh };
}
