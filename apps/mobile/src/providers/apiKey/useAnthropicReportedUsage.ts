import { useEffect, useRef, useState } from 'react';
import type {
  ApiKeyConsentCredential,
  ApiKeyCredentialStore,
} from './apiKeyCredentialStore';
import {
  createProviderUsageOwner,
  type ProviderUsageOwner,
} from '../providerUsage';
import {
  currentProviderReportedUsage,
  type ProviderReportedUsage,
} from '../providerReportedUsage';
import { readAnthropicOrganizationAnalytics } from './anthropicOrganizationAnalytics';
import type {
  ApiKeyRouteAction,
  ApiKeyRouteActions,
} from './useApiKeyRouteActions';
import type { ApiHttpTransport } from './apiKeyProviderTypes';

type Owner = { credential: ApiKeyConsentCredential; owner: ProviderUsageOwner };
const hour = 60 * 60 * 1000;

/** Use completed hours in this UTC calendar month, matching the provider's reporting
 * interval. No synthetic percentage or client-derived price. */
export function currentAnthropicReportingPeriod(now: number) {
  const date = new Date(now);
  if (!Number.isFinite(now) || !Number.isFinite(date.getTime())) return;
  const startingAt = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const endingAt = Math.floor(now / hour) * hour;
  if (endingAt <= startingAt) return;
  return {
    startingAt: new Date(startingAt).toISOString(),
    endingAt: new Date(endingAt).toISOString(),
  };
}

/** A mounted Settings detail owns the non-secret receipt, not the API key. An explicit
 * refresh performs metadata and reporting reads only for its current stored epoch. */
export function useAnthropicReportedUsage(
  store: ApiKeyCredentialStore,
  routeActions: ApiKeyRouteActions,
  transport?: ApiHttpTransport,
) {
  const bound = useRef<Owner | undefined>(undefined);
  const pending = useRef<ApiKeyRouteAction | undefined>(undefined);
  const [owner, setOwner] = useState<Owner>();
  const [snapshot, setSnapshot] = useState<ProviderReportedUsage>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    let revision = 0;
    const retire = () => {
      revision++;
      bound.current = undefined;
      pending.current?.cancel();
      pending.current = undefined;
      if (alive) {
        setOwner(undefined);
        setSnapshot(undefined);
        setBusy(false);
        setFailed(false);
      }
    };
    const load = async () => {
      const request = ++revision;
      const credential = await store.consentCredential();
      if (
        !alive ||
        request !== revision ||
        !credential?.anthropicWorkspace ||
        !credential.isCurrent()
      )
        return;
      const value = {
        credential,
        owner: createProviderUsageOwner('anthropic-api'),
      };
      bound.current = value;
      setOwner(value);
    };
    const unwatch = store.subscribe(retire, () => {
      load();
    });
    load();
    return () => {
      alive = false;
      retire();
      unwatch();
    };
  }, [store]);

  const refresh = async () => {
    const captured = bound.current;
    const period = currentAnthropicReportingPeriod(Date.now());
    if (
      !captured ||
      !period ||
      pending.current ||
      !captured.credential.isCurrent()
    )
      return;
    const controller = routeActions.begin();
    if (!controller) return;
    pending.current = controller;
    const ownerCurrent = () =>
      bound.current === captured && captured.credential.isCurrent();
    const actionCurrent = () =>
      pending.current === controller && controller.current();
    const cancel = () => {
      if (ownerCurrent() && pending.current === controller) {
        pending.current = undefined;
        setBusy(false);
      }
    };
    controller.signal.addEventListener('abort', cancel, { once: true });
    setBusy(true);
    setFailed(false);
    try {
      const value = await readAnthropicOrganizationAnalytics({
        store,
        owner: captured.owner,
        inferenceEpoch: captured.credential.epoch,
        period,
        ownerCurrent,
        actionCurrent,
        signal: controller.signal,
        identityTransport: transport,
        reportingTransport: transport,
      });
      if (ownerCurrent() && actionCurrent()) {
        setSnapshot(value);
        setFailed(!value);
      }
    } finally {
      controller.signal.removeEventListener('abort', cancel);
      if (ownerCurrent() && actionCurrent()) {
        pending.current = undefined;
        setBusy(false);
      }
      controller.finish();
    }
  };

  return {
    eligible: !!owner && owner.credential.isCurrent(),
    snapshot: currentProviderReportedUsage(owner?.owner, snapshot),
    busy,
    failed,
    refresh,
  };
}
