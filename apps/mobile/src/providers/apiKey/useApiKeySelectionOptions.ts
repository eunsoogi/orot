import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderSelectionOption } from '../selection/types';
import { apiKeyProviders } from './apiKeyProviderRegistry';
import { apiKeyCredentialStore } from './apiKeyCredentialStore';
import {
  loadApiKeySelectionOptions,
  type ApiKeyCatalogState,
  type ApiKeySelectionDependencies,
} from './apiKeySelectionOptions';

/** Catalog refresh exposed to the compact account headers in the language and
 * calendar tabs. `states` is absent until the first load finishes. */
export interface ApiKeyCatalogControls {
  readonly refreshing: boolean;
  readonly states?: Readonly<Record<string, ApiKeyCatalogState>>;
  refresh(): void;
}

/** Loads connected API-key catalogs for the selection screen and reloads them when the
 * screen refreshes or any vendor key changes. Disconnected vendors add no rows. */
export function useApiKeySelectionOptions(
  refreshKey: number,
  dependencies?: ApiKeySelectionDependencies,
): {
  readonly options: readonly ProviderSelectionOption[];
} & ApiKeyCatalogControls {
  const [options, setOptions] = useState<readonly ProviderSelectionOption[]>(
    [],
  );
  const [states, setStates] =
    useState<Readonly<Record<string, ApiKeyCatalogState>>>();
  const [revision, setRevision] = useState(0);
  const [requested, setRequested] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // A manual refresh keeps the current rows so the header that started it stays put.
  const keepRows = useRef(false);
  useEffect(() => {
    const storeFor = dependencies?.storeFor ?? apiKeyCredentialStore;
    const unsubscribe = (dependencies?.providers ?? apiKeyProviders).map(
      descriptor =>
        storeFor(descriptor).subscribe(() => setRevision(value => value + 1)),
    );
    return () => unsubscribe.forEach(stop => stop());
  }, [dependencies]);
  useEffect(() => {
    const controller = new AbortController();
    if (!keepRows.current) {
      setOptions([]);
      setStates(undefined);
    }
    keepRows.current = false;
    setRefreshing(true);
    loadApiKeySelectionOptions({ ...dependencies, signal: controller.signal })
      .then(loaded => {
        if (controller.signal.aborted) return;
        setOptions(loaded.options);
        setStates(loaded.states);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [refreshKey, revision, requested, dependencies]);
  const refresh = useCallback(() => {
    keepRows.current = true;
    setRequested(value => value + 1);
  }, []);
  return { options, refreshing, states, refresh };
}
