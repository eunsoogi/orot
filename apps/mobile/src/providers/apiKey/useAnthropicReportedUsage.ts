import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  ApiKeyConsentCredential,
  ApiKeyCredentialStore,
} from './apiKeyCredentialStore';
import {
  createProviderUsageOwner,
  type ProviderUsageOwner,
} from '../providerUsage';
import {
  reportedCostView,
  settleReportedCost,
  type ReportedCostRecord,
  type ReportedCostNotice,
} from '../providerReportedUsage';
import { readAnthropicOrganizationAnalytics } from './anthropicOrganizationAnalytics';
import type {
  ApiKeyRouteAction,
  ApiKeyRouteActions,
} from './useApiKeyRouteActions';
import type {
  AnthropicWorkspaceScope,
  ApiHttpTransport,
} from './apiKeyProviderTypes';
import type { ApiKeyAccountState } from './useApiKeyAccount';

type DisplayOwner = {
  store: ApiKeyCredentialStore;
  epoch: string;
  workspace: AnthropicWorkspaceScope;
  owner: ProviderUsageOwner;
};
type BoundOwner = {
  display: DisplayOwner;
  credential: ApiKeyConsentCredential;
};

function sameCredential(
  previous: DisplayOwner,
  credential: ApiKeyConsentCredential,
) {
  return (
    previous.epoch === credential.epoch &&
    previous.workspace.organizationId ===
      credential.anthropicWorkspace?.organizationId &&
    previous.workspace.workspaceId ===
      credential.anthropicWorkspace?.workspaceId
  );
}
const hour = 60 * 60 * 1000;

/** Use completed hours in this UTC calendar month, matching the provider's reporting
 * interval. No synthetic percentage or client-derived price. */
export function currentAnthropicReportingPeriod(now: number) {
  const date = new Date(now);
  if (!Number.isFinite(now) || !Number.isFinite(date.getTime())) return;
  const startingAt = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const endingAt = Math.floor(now / hour) * hour;
  if (endingAt <= startingAt) return { availableAt: startingAt + hour };
  return {
    period: {
      startingAt: new Date(startingAt).toISOString(),
      endingAt: new Date(endingAt).toISOString(),
    },
  };
}

/** A mounted Settings detail owns the non-secret receipt, not the API key. An explicit
 * refresh performs metadata and reporting reads only for its current stored epoch. */
export function useAnthropicReportedUsage(
  store: ApiKeyCredentialStore,
  routeActions: ApiKeyRouteActions,
  transport?: ApiHttpTransport,
  accountAction?: Pick<ApiKeyAccountState, 'pending' | 'isPending'>,
) {
  const bound = useRef<BoundOwner | undefined>(undefined);
  const pending = useRef<ApiKeyRouteAction | undefined>(undefined);
  const displayed = useRef<DisplayOwner | undefined>(undefined);
  const account = useRef(accountAction);
  const currentStore = useRef(store);
  account.current = accountAction;
  currentStore.current = store;
  const [owner, setOwner] = useState<DisplayOwner>();
  const [record, setRecord] = useState<ReportedCostRecord>();
  const [notice, setNotice] = useState<ReportedCostNotice>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    let revision = 0;
    const clearDisplay = () => {
      displayed.current = undefined;
      if (alive) {
        setOwner(undefined);
        setRecord(undefined);
        setNotice(undefined);
      }
    };
    const retire = () => {
      revision++;
      bound.current = undefined;
      const action = pending.current;
      pending.current = undefined;
      action?.cancel();
      if (alive) setBusy(false);
      // A local pending action may keep the display. An external mutation
      // hides it until its exact persisted owner is confirmed. Neither
      // retains a request witness; only a proven same identity restores it.
      if (alive && !account.current?.isPending()) setOwner(undefined);
    };
    const load = async () => {
      const request = ++revision;
      const credential = await store.consentCredential();
      if (!alive || request !== revision) return;
      if (!credential?.anthropicWorkspace || !credential.isCurrent()) {
        clearDisplay();
        return;
      }
      const previous = displayed.current;
      const same =
        previous?.store === store && sameCredential(previous, credential);
      const value: DisplayOwner = {
        store,
        epoch: credential.epoch,
        workspace: credential.anthropicWorkspace,
        owner: same
          ? previous.owner
          : createProviderUsageOwner('anthropic-api'),
      };
      if (!same) {
        setRecord(undefined);
        setNotice(undefined);
      }
      displayed.current = value;
      bound.current = { display: value, credential };
      setOwner(value);
    };
    const unwatch = store.subscribe(retire, () => {
      load();
    });
    load();
    return () => {
      alive = false;
      retire();
      clearDisplay();
      unwatch();
    };
  }, [store]);

  useLayoutEffect(() => {
    if (accountAction?.pending) pending.current?.cancel();
  }, [accountAction?.pending]);

  const refresh = async () => {
    const captured = bound.current;
    const availability = currentAnthropicReportingPeriod(Date.now());
    if (
      account.current?.isPending() ||
      !captured ||
      captured.display.store !== store ||
      !availability ||
      pending.current ||
      !captured.credential.isCurrent()
    )
      return;
    const controller = routeActions.begin();
    if (!controller) return;
    if (!availability.period) {
      // No completed UTC hour exists yet. This is not a provider check.
      setNotice({
        owner: captured.display.owner,
        availableAt: availability.availableAt,
      });
      controller.finish();
      return;
    }
    setNotice(undefined);
    pending.current = controller;
    const ownerCurrent = () =>
      bound.current === captured &&
      currentStore.current === captured.display.store &&
      captured.credential.isCurrent();
    const actionCurrent = () =>
      pending.current === controller &&
      controller.current() &&
      !account.current?.isPending();
    const cancel = () => {
      if (pending.current === controller) {
        pending.current = undefined;
        setBusy(false);
      }
    };
    controller.signal.addEventListener('abort', cancel, { once: true });
    // The settled record stays as it is, so a stopped check returns to it unchanged.
    setBusy(true);
    try {
      const value = await readAnthropicOrganizationAnalytics({
        store,
        owner: captured.display.owner,
        inferenceEpoch: captured.credential.epoch,
        period: availability.period,
        ownerCurrent,
        actionCurrent,
        signal: controller.signal,
        identityTransport: transport,
        reportingTransport: transport,
      });
      if (ownerCurrent() && actionCurrent()) {
        setRecord(previous =>
          settleReportedCost(captured.display.owner, previous, value),
        );
      }
    } finally {
      controller.signal.removeEventListener('abort', cancel);
      if (pending.current === controller) {
        pending.current = undefined;
        setBusy(false);
      }
      controller.finish();
    }
  };

  const live = bound.current;
  const verifiedOwner =
    live !== undefined && live.display === owner && live.credential.isCurrent();
  return {
    // After a successful local action, do not show an old epoch while the
    // new persisted owner is still being read. Failed storage actions wait
    // for their positive state read before releasing the pending control.
    eligible:
      owner?.store === store &&
      (verifiedOwner || accountAction?.pending === true),
    disabled: accountAction?.pending || !verifiedOwner,
    view: reportedCostView({
      owner: owner?.store === store ? owner.owner : undefined,
      record,
      notice,
      checking: busy && !accountAction?.pending,
    }),
    spendLimit:
      owner?.store === store &&
      record?.owner === owner.owner &&
      record.spendLimit &&
      record.spendLimit.observedAt <= Date.now()
        ? record.spendLimit
        : undefined,
    refresh,
  };
}
