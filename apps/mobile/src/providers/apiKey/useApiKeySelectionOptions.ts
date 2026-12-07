import { useEffect, useState } from 'react';
import type { ProviderSelectionOption } from '../selection/types';
import { apiKeyProviders } from './apiKeyProviderRegistry';
import { apiKeyCredentialStore } from './apiKeyCredentialStore';
import {
  loadApiKeySelectionOptions,
  type ApiKeySelectionDependencies,
} from './apiKeySelectionOptions';

/** Loads connected API-key catalogs for the selection screen and reloads them when the
 * screen refreshes or any vendor key changes. Disconnected vendors add no rows. */
export function useApiKeySelectionOptions(
  refreshKey: number,
  dependencies?: ApiKeySelectionDependencies,
): readonly ProviderSelectionOption[] {
  const [options, setOptions] = useState<readonly ProviderSelectionOption[]>(
    [],
  );
  const [revision, setRevision] = useState(0);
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
    setOptions([]);
    loadApiKeySelectionOptions({ ...dependencies, signal: controller.signal })
      .then(loaded => {
        if (!controller.signal.aborted) setOptions(loaded.options);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [refreshKey, revision, dependencies]);
  return options;
}
