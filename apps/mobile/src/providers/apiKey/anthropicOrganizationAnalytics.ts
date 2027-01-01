import { reportingInstantAtOrBefore } from './anthropicReportingPeriod';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
import type { ApiHttpTransport } from './apiKeyProviderTypes';
import {
  fetchAnthropicAccountIdentityTransport,
  fetchAnthropicOrganizationTransport,
} from './apiKeyHttp';
import { scopedApiKeyDescriptor } from './anthropicWorkspaceScope';
import type { ProviderUsageOwner } from '../providerUsage';
import type {
  ProviderReportedUsage,
  ReportingPeriod,
} from '../providerReportedUsage';
import {
  readAnthropicOrganizationAnalyticsAggregate,
  validPeriod,
} from './anthropicOrganizationAnalyticsRead';

import { readAnthropicMonthlySpendLimit } from './anthropicMonthlySpendLimit';

type Reading = ProviderReportedUsage['readings'][number];

/** One already connected organization-scoped Developer key. An explicit reporting
 * refresh first confirms the same epoch's exact workspace from provider metadata.
 * No alternate key, account-wide fallback, role grant, or write endpoint exists. */
export async function readAnthropicOrganizationAnalytics(input: {
  store: ApiKeyCredentialStore;
  owner: ProviderUsageOwner;
  inferenceEpoch: string;
  period: ReportingPeriod;
  ownerCurrent(): boolean;
  actionCurrent(): boolean;
  signal: AbortSignal;
  identityTransport?: ApiHttpTransport;
  reportingTransport?: ApiHttpTransport;
  now?: () => number;
}): Promise<ProviderReportedUsage | undefined> {
  const { store, owner, period, signal } = input;
  const now = input.now ?? Date.now;
  const action = () =>
    !signal.aborted && input.ownerCurrent() && input.actionCurrent();
  if (
    store.descriptor.id !== 'anthropic-api' ||
    owner.provider !== 'anthropic-api' ||
    !action() ||
    !validPeriod(period, now())
  )
    return;
  try {
    const witness = await store.consentCredential();
    if (!witness?.anthropicWorkspace || witness.epoch !== input.inferenceEpoch)
      return;
    const scope = {
      kind: 'workspace' as const,
      ...witness.anthropicWorkspace,
      product: 'messages_api' as const,
    };
    const isCurrent = () => witness.isCurrent() && input.ownerCurrent();
    const current = () => action() && isCurrent();
    if (!current()) return;
    const key = await store.requestKey(witness.epoch);
    if (!key || !current()) return;
    const identityTransport =
      input.identityTransport ?? fetchAnthropicAccountIdentityTransport;
    const descriptor = scopedApiKeyDescriptor(
      store.descriptor,
      scope.workspaceId,
    );
    const identity = await identityTransport(
      descriptor.wire.modelsRequest(key),
      signal,
    );
    if (
      !current() ||
      identity.status !== 200 ||
      !descriptor.wire.parseModels(identity.json, true) ||
      identity.accountIdentity?.organizationId !== scope.organizationId ||
      identity.accountIdentity?.workspaceId !== scope.workspaceId
    )
      return;
    const transport =
      input.reportingTransport ?? fetchAnthropicOrganizationTransport;
    const read = async (kind: Reading['kind']) => {
      try {
        return await readAnthropicOrganizationAnalyticsAggregate({
          kind,
          scope,
          period,
          key,
          transport,
          current,
          signal,
          now,
        });
      } catch {
        return current() ? { kind, status: 'failed' as const } : undefined;
      }
    };
    const usage = await read('usage');
    if (!usage || !current()) return;
    const cost: Reading | undefined =
      usage.status === 'unavailable' && usage.reason === 'access'
        ? { kind: 'cost', status: 'unavailable', reason: 'access' }
        : await read('cost');
    if (!cost || !current()) return;
    const spendLimit = await readAnthropicMonthlySpendLimit({
      scope,
      key,
      transport,
      current,
      signal,
    });
    if (!spendLimit || !current()) return;
    const observedAt = now();
    if (
      !current() ||
      !validPeriod(period, observedAt) ||
      [usage, cost].some(
        reading =>
          reading.status === 'available' &&
          !reportingInstantAtOrBefore(reading.dataRefreshedAt, observedAt),
      )
    )
      return;
    return {
      owner,
      source: 'organization_analytics',
      scope,
      period,
      observedAt,
      readings: [usage, cost],
      spendLimit,
      isCurrent,
    };
  } catch {
    return undefined;
  }
}
