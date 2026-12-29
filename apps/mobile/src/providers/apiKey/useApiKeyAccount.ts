import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import type { ApiHttpTransport } from './apiKeyProviderTypes';
import type {
  ApiKeyRouteAction,
  ApiKeyRouteActions,
} from './useApiKeyRouteActions';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
import {
  connectApiKey,
  disconnectApiKey,
  type ApiKeyConnectionResult,
} from './apiKeyConnection';

/** Storage owner behind one account card. Each provider keeps its own storage;
 * the card only sees connection results, never a stored key. */
export interface ApiKeyAccountAdapter {
  status(): Promise<{ readonly connected: boolean }>;
  connect(
    key: string,
    action?: ApiKeyRouteAction,
  ): Promise<ApiKeyConnectionResult>;
  disconnect(): Promise<ApiKeyConnectionResult>;
}

/** State every API-key account card renders, whatever stores the key. */
export interface ApiKeyAccountState {
  readonly connected: boolean;
  /** Reading the stored state or running an action. Blocks every input. */
  readonly busy: boolean;
  /** A connect or disconnect action is running. */
  readonly pending: boolean;
  /** Synchronous action guard, including before React publishes the pending state. */
  isPending(): boolean;
  readonly readFailed: boolean;
  /** One line telling the user what to do next, or null. */
  readonly error: string | null;
  connect(key: string): Promise<ApiKeyConnectionResult | null>;
  disconnect(): Promise<ApiKeyConnectionResult | null>;
  clearError(): void;
}

/** Error copy shared by every provider. Success has no message: the status word in
 * the card header changes instead. Native error payloads are never shown. */
export function apiKeyConnectionError(
  result: ApiKeyConnectionResult,
): string | null {
  if (result.status !== 'failed') return null;
  if (result.kind === 'storage') return t('apiKeyProvider.saveFailed');
  return t(`apiKeyProvider.error.${result.kind}`);
}

/** Connection state for one account. The typed key lives only in the field owner
 * until submitted; this hook keeps a boolean connection state, never the key. */
export function useApiKeyAccountState(
  adapter: ApiKeyAccountAdapter,
  routeActions?: ApiKeyRouteActions,
): ApiKeyAccountState {
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(true);
  const [pending, setPending] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(false);
  const locked = useRef(false);

  useEffect(() => {
    alive.current = true;
    adapter
      .status()
      .then(value => {
        if (alive.current) setConnected(value.connected);
      })
      .catch(() => {
        if (!alive.current) return;
        // A failed read blocks writes so a hidden key is never replaced blindly.
        setReadFailed(true);
        setError(t('apiKeyCard.reopen'));
      })
      .finally(() => {
        if (alive.current) setBusy(false);
      });
    return () => {
      alive.current = false;
    };
  }, [adapter]);

  const run = useCallback(
    async (
      work: (action?: ApiKeyRouteAction) => Promise<ApiKeyConnectionResult>,
    ) => {
      if (locked.current) return null;
      const action = routeActions?.begin();
      if (routeActions && !action) return null;
      locked.current = true;
      setBusy(true);
      setPending(true);
      setError(null);
      try {
        const result = await work(action);
        if (!alive.current) return null;
        // A rejected pre-write action keeps the previous connection state.
        if (result.status !== 'failed')
          setConnected(result.status === 'connected');
        else if (result.kind === 'storage') {
          // A failed native write is not proof that the previous item still exists.
          try {
            const observed = await adapter.status();
            if (alive.current) setConnected(observed.connected);
          } catch {
            if (alive.current) setReadFailed(true);
          }
        }
        if (!alive.current) return null;
        if (action?.current() === false) return null;
        setError(apiKeyConnectionError(result));
        return result;
      } finally {
        action?.finish();
        locked.current = false;
        if (alive.current) {
          setBusy(false);
          setPending(false);
        }
      }
    },
    [adapter, routeActions],
  );

  return {
    connected,
    busy,
    pending,
    isPending: () => locked.current,
    readFailed,
    error,
    connect: key => run(action => adapter.connect(key, action)),
    disconnect: () => run(() => adapter.disconnect()),
    /** Editing starts from a clean slate. A storage read failure stays visible
     * because it still blocks every action. */
    clearError: () => {
      if (!locked.current && !readFailed) setError(null);
    },
  };
}

/** Registry vendors: verify against the vendor catalog, then store per vendor. */
export function useApiKeyAccount(
  store: ApiKeyCredentialStore,
  transport?: ApiHttpTransport,
  routeActions?: ApiKeyRouteActions,
): ApiKeyAccountState {
  const adapter = useMemo<ApiKeyAccountAdapter>(
    () => ({
      status: () => store.status(),
      connect: (key, action) =>
        connectApiKey(store, key, {
          transport,
          signal: action?.signal,
          isCurrent: action?.current,
        }),
      disconnect: () => disconnectApiKey(store),
    }),
    [store, transport],
  );
  return useApiKeyAccountState(adapter, routeActions);
}
