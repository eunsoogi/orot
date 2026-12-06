import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import type { ApiHttpTransport } from './apiKeyProviderTypes';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
import {
  checkApiKeyConnection,
  connectApiKey,
  disconnectApiKey,
  type ApiKeyConnectionResult,
} from './apiKeyConnection';

export interface ApiKeyAccountStatus {
  readonly text: string;
  readonly isError: boolean;
}

/** Presentation for the shared connection result; vendor names come from the registry. */
export function apiKeyConnectionMessage(
  result: ApiKeyConnectionResult,
  provider: string,
): ApiKeyAccountStatus {
  if (result.status === 'connected')
    return {
      text: t('apiKeyProvider.connected', {
        provider,
        count: result.modelCount,
      }),
      isError: false,
    };
  if (result.status === 'disconnected')
    return {
      text: t('apiKeyProvider.disconnected', { provider }),
      isError: false,
    };
  const kind = result.kind;
  if (kind === 'storage')
    return { text: t('apiKeyProvider.saveFailed'), isError: true };
  return { text: t(`apiKeyProvider.error.${kind}`), isError: true };
}

/** Connection state for one vendor account. The typed key lives only in the field
 * owner until submitted; this hook keeps a boolean connection state, never the key. */
export function useApiKeyAccount(
  store: ApiKeyCredentialStore,
  transport?: ApiHttpTransport,
) {
  const provider = store.descriptor.displayName;
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [status, setStatus] = useState<ApiKeyAccountStatus | null>(null);
  const alive = useRef(false);
  const locked = useRef(false);

  useEffect(() => {
    alive.current = true;
    store
      .status()
      .then(value => {
        if (alive.current) setConnected(value.connected);
      })
      .catch(() => {
        if (!alive.current) return;
        setReadFailed(true);
        setStatus({ text: t('apiKeyProvider.readFailed'), isError: true });
      })
      .finally(() => {
        if (alive.current) setBusy(false);
      });
    return () => {
      alive.current = false;
    };
  }, [store]);

  const run = useCallback(
    async (work: () => Promise<ApiKeyConnectionResult>) => {
      if (locked.current) return null;
      locked.current = true;
      setBusy(true);
      setStatus({ text: t('apiKeyProvider.checking'), isError: false });
      try {
        const result = await work();
        if (!alive.current) return null;
        if (result.status !== 'failed')
          setConnected(result.status === 'connected');
        setStatus(apiKeyConnectionMessage(result, provider));
        return result;
      } finally {
        locked.current = false;
        if (alive.current) setBusy(false);
      }
    },
    [provider],
  );

  return {
    connected,
    busy,
    readFailed,
    status,
    connect: (key: string) =>
      run(() => connectApiKey(store, key, { transport })),
    refresh: () => run(() => checkApiKeyConnection(store, { transport })),
    disconnect: () => run(() => disconnectApiKey(store)),
    /** Editing starts from a clean slate, as in the OpenAI API panel. A storage read
     * failure stays visible because it still blocks every action. */
    clearStatus: () => {
      if (!locked.current && !readFailed) setStatus(null);
    },
  };
}
