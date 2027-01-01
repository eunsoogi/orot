import type { ApiHttpTransport } from './apiKeyProviderTypes';
import type {
  ProviderReportedUsage,
  ReportedSpendLimit,
} from '../providerReportedUsage';
import { anthropicApiVersion } from './anthropicMessagesWire';
import { isRecord } from './wireJson';

export type SpendLimitScope = ProviderReportedUsage['scope'];

/** The Console EAP lists monthly workspace caps in the billing currency's
 * minor unit. Keep integer decimal strings exact even for large amounts. */
function amountInCurrency(amount: string, currency: string) {
  if (!/^[0-9]+$/.test(amount) || !/^[A-Z]{3}$/.test(currency)) return;
  const digits = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).resolvedOptions().maximumFractionDigits;
  if (digits === undefined) return;
  const value = amount.replace(/^0+(?=\d)/, '').padStart(digits + 1, '0');
  return digits ? value.slice(0, -digits) + '.' + value.slice(-digits) : value;
}

/** The pre-verified Developer key is the only credential used. Filter before
 * fetching and independently verify the returned organization and workspace.
 * This is a configured monthly cap, not the Messages-only analytics total or
 * the organization's effective tier cap. An absent row is not proof of no cap. */
export async function readAnthropicMonthlySpendLimit(input: {
  scope: SpendLimitScope;
  key: string;
  transport: ApiHttpTransport;
  current(): boolean;
  signal: AbortSignal;
}): Promise<ReportedSpendLimit | undefined> {
  const { scope, key, transport, current, signal } = input;
  const failed = { status: 'failed' } as const;
  let found: ReportedSpendLimit | undefined;
  let cursor: string | undefined;
  const seen = new Set<string>();
  try {
    do {
      if (!current()) return;
      const query = new URLSearchParams();
      query.append('scope_type[]', 'workspace');
      query.append('workspace_id', scope.workspaceId);
      if (cursor) query.append('page', cursor);
      const response = await transport(
        {
          method: 'GET',
          url:
            'https://api.anthropic.com/v1/organizations/spend_limits?' +
            query.toString(),
          headers: {
            authorization: 'Bearer ' + key,
            'anthropic-version': anthropicApiVersion,
            'anthropic-beta': 'spend-limit-reads-2026-09-26',
          },
        },
        signal,
      );
      if (!current()) return;
      if (response.status === 401 || response.status === 403)
        return { status: 'unavailable' };
      if (
        response.status === 400 &&
        isRecord(response.json) &&
        isRecord(response.json.error) &&
        isRecord(response.json.error.details) &&
        response.json.error.details.error_code ===
          'organization_type_not_supported'
      )
        return { status: 'unavailable' };
      if (
        response.status !== 200 ||
        response.accountIdentity?.organizationId !== scope.organizationId ||
        response.accountIdentity.workspaceId !== undefined ||
        !isRecord(response.json) ||
        !Array.isArray(response.json.data)
      )
        return failed;
      for (const row of response.json.data) {
        if (
          found ||
          !isRecord(row) ||
          row.type !== 'spend_limit' ||
          typeof row.id !== 'string' ||
          !row.id.startsWith('spl_') ||
          row.period !== 'monthly' ||
          row.is_enabled !== true ||
          !isRecord(row.scope) ||
          row.scope.type !== 'workspace' ||
          row.scope.workspace_id !== scope.workspaceId ||
          typeof row.currency !== 'string' ||
          !/^[A-Z]{3}$/.test(row.currency)
        )
          return failed;
        if (row.amount === null) {
          found = { status: 'none' };
        } else if (typeof row.amount === 'string') {
          const amount = amountInCurrency(row.amount, row.currency);
          if (amount === undefined) return failed;
          found = { status: 'available', amount, currency: row.currency };
        } else return failed;
      }
      const next = response.json.next_page;
      if (next === null) break;
      if (typeof next !== 'string' || !next || seen.has(next)) return failed;
      seen.add(next);
      cursor = next;
    } while (current());
    return current() ? (found ?? { status: 'unknown' }) : undefined;
  } catch {
    return current() ? failed : undefined;
  }
}
