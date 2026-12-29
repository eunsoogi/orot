import type { ApiHttpTransport } from './apiKeyProviderTypes';
import { anthropicApiVersion } from './anthropicMessagesWire';
import type {
  ProviderReportedMetric,
  ProviderReportedUsage,
  ReportingPeriod,
} from '../providerReportedUsage';
import { isRecord } from './wireJson';
import {
  reportingInstant,
  reportingInstantAtOrBefore,
  sameReportingInstant,
  validPeriod,
} from './anthropicReportingPeriod';
export { validPeriod } from './anthropicReportingPeriod';

type Reading = ProviderReportedUsage['readings'][number];
type Kind = Reading['kind'];
type Scope = ProviderReportedUsage['scope'];
function count(
  kind: 'tokens' | 'requests',
  value: unknown,
): ProviderReportedMetric[] {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? [{ kind, amount: String(value), unit: 'count' }]
    : [];
}

/** Provider cost is a decimal string in US cents, already discounted but before
 * credits. Shift two decimal places without binary floating-point arithmetic. */
function usdBeforeCredits(
  cost: Record<string, unknown>,
): ProviderReportedMetric[] {
  if (cost.currency !== 'USD' || typeof cost.amount !== 'string') return [];
  const match = /^(-?)(\d+)\.(\d{6})$/.exec(cost.amount);
  if (!match) return [];
  const digits = match[2]!.padStart(3, '0');
  return [
    {
      kind: 'cost_before_credits',
      unit: 'currency',
      currency: 'USD',
      amount:
        match[1] + digits.slice(0, -2) + '.' + digits.slice(-2) + match[3],
    },
  ];
}

function analyticsRequest(
  kind: Kind,
  scope: Scope,
  period: ReportingPeriod,
  key: string,
  cursor?: string,
) {
  const query = new URLSearchParams();
  query.append('starting_at', period.startingAt);
  query.append('ending_at', period.endingAt);
  query.append('workspace_ids[]', scope.workspaceId);
  query.append('group_by[]', 'workspace_id');
  query.append('products[]', scope.product);
  query.append('group_by[]', 'product');
  if (cursor) query.append('page', cursor);
  return {
    method: 'GET' as const,
    url:
      'https://api.anthropic.com/v1/organizations/analytics/' +
      kind +
      '?' +
      query.toString(),
    headers: {
      authorization: 'Bearer ' + key,
      'anthropic-version': anthropicApiVersion,
      'anthropic-beta': 'analytics-usage-cost-2026-08-24',
    },
  };
}

export async function readAnthropicOrganizationAnalyticsAggregate(input: {
  kind: Kind;
  scope: Scope;
  period: ReportingPeriod;
  key: string;
  transport: ApiHttpTransport;
  current: () => boolean;
  signal: AbortSignal;
  now: () => number;
}): Promise<Reading | undefined> {
  const { kind, scope, period, key, transport, current, signal, now } = input;
  const failed = { kind, status: 'failed' } as const;
  if (!validPeriod(period, now())) return failed;
  const unavailable = {
    kind,
    status: 'unavailable',
    reason: 'no_data',
  } as const;
  let cursor: string | undefined;
  let refreshedAt: string | undefined;
  let metrics: ProviderReportedMetric[] | undefined;
  const seen = new Set<string>();
  do {
    if (!current()) return;
    const response = await transport(
      analyticsRequest(kind, scope, period, key, cursor),
      signal,
    );
    if (!current()) return;
    // A 400 can be a malformed reporting request, not proof of missing access.
    if (response.status === 401 || response.status === 403)
      return { kind, status: 'unavailable', reason: 'access' } as const;
    if (response.status !== 200 || !isRecord(response.json)) return failed;
    if (
      response.accountIdentity?.organizationId !== scope.organizationId ||
      response.accountIdentity.workspaceId !== undefined
    )
      return;
    const page = response.json;
    if (!Array.isArray(page.data) || typeof page.has_more !== 'boolean')
      return failed;
    if (
      page.data_refreshed_at === null &&
      !page.data.length &&
      !page.has_more &&
      !metrics &&
      !refreshedAt
    )
      return unavailable;
    if (
      typeof page.data_refreshed_at !== 'string' ||
      !reportingInstantAtOrBefore(page.data_refreshed_at, now())
    )
      return failed;
    if (
      refreshedAt &&
      !sameReportingInstant(refreshedAt, page.data_refreshed_at)
    )
      return failed;
    refreshedAt = page.data_refreshed_at;
    for (const row of page.data) {
      if (!isRecord(row) || !isRecord(row.group)) return failed;
      // Single-organization report uses the same authenticated key. Verify the returned workspace/product and reject any foreign organization if present.
      // An unexpected scope invalidates the entire read, not just a single row.
      if (
        (row.group.organization_id != null &&
          row.group.organization_id !== scope.organizationId) ||
        row.group.workspace_id !== scope.workspaceId ||
        row.group.product !== scope.product
      )
        return;
      if (
        !sameReportingInstant(row.starting_at, period.startingAt) ||
        !sameReportingInstant(row.ending_at, period.endingAt) ||
        metrics
      )
        return failed;
      const value = row[kind];
      if (!isRecord(value)) return failed;
      metrics =
        kind === 'usage'
          ? [
              ...count('tokens', value.total_tokens),
              ...count('requests', value.requests),
            ]
          : usdBeforeCredits(value);
      if (!metrics.length) return failed;
    }
    if (!page.has_more) {
      if (page.next_page !== null && page.next_page !== undefined)
        return failed;
      break;
    }
    if (
      typeof page.next_page !== 'string' ||
      !page.next_page ||
      seen.has(page.next_page)
    )
      return failed;
    cursor = page.next_page;
    seen.add(cursor);
  } while (current());
  if (!current()) return;
  // Absence does not prove zero even when the reporting endpoint succeeds.
  if (!metrics || !refreshedAt) return unavailable;
  return {
    kind,
    status: 'available',
    metrics,
    dataRefreshedAt: refreshedAt,
    partial:
      reportingInstant(refreshedAt)!.milliseconds <
      reportingInstant(period.endingAt)!.milliseconds,
  };
}
