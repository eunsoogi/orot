export type UsageProvider =
  'chatgpt' | 'openai-api' | 'anthropic-api' | 'gemini-api';

export const officialProviderUsagePages: Record<UsageProvider, string> = {
  chatgpt: 'https://chatgpt.com/settings/usage',
  'openai-api': 'https://platform.openai.com/usage',
  'anthropic-api': 'https://platform.claude.com/spending/api-usage',
  'gemini-api': 'https://aistudio.google.com/usage',
};

/** Credits are a different view from usage or spend. These official public
 * destinations are never parameterized with account or device data. */
export const officialProviderCreditPages: Partial<
  Record<UsageProvider, string>
> = {
  'openai-api':
    'https://platform.openai.com/settings/organization/billing/credit-grants',
  'anthropic-api': 'https://platform.claude.com/spending/billing',
  'gemini-api': 'https://console.cloud.google.com/billing/credits',
};

export const officialGeminiBillingPage = 'https://aistudio.google.com/billing';

const usageOwner = Symbol('providerUsageOwner');

/** This identity is not authorization. Only the authorized connection owner
 * should create a fresh one for each account/organization or credential revision;
 * never derive it from a provider, email, display name or persisted token. */
export function createProviderUsageOwner(provider: UsageProvider) {
  return Object.freeze({ provider, [usageOwner]: true as const });
}
export type ProviderUsageOwner = ReturnType<typeof createProviderUsageOwner>;

type KnownWindow = {
  status: 'available';
  usedPercent: number;
  /** Provider-issued RFC 3339 absolute instant; not computed from a plan. */
  resetsAt?: string;
};
type ShortWindow = KnownWindow | { status: 'not_applicable' };

type AccountUsage = { readonly owner: ProviderUsageOwner };
export type ProviderUsageSnapshot = AccountUsage &
  (
    | { status: 'loading' | 'unavailable' | 'failed' | 'invalidated' }
    | {
        status: 'ready';
        observedAt: number;
        validUntil: number;
        kind: 'chatgpt_windows';
        fiveHour?: ShortWindow;
        weekly?: KnownWindow;
      }
    | {
        status: 'ready';
        observedAt: number;
        validUntil: number;
        kind: 'credit_grant';
        used?: CreditGrantAmount;
        maximum?: CreditGrantAmount;
      }
  );

/** Attach only to explicit matching credits data from the authorized account,
 * never to billed cost, token quota, alert target or a configured spending cap. */
type CreditGrantAmount = {
  evidence: 'provider_credit_grant';
  value: number;
  unit: 'credits' | 'currency';
  currency?: string;
  grant: string;
  period: string;
};

type WindowValue = { remaining: number; resetsAt?: Date };
export type UsageMeter =
  | { key: 'fiveHour' | 'weekly'; value?: WindowValue }
  | {
      key: 'billing';
      amounts?: { used: CreditGrantAmount; maximum: CreditGrantAmount };
    };

/** The view is a cache consumer, not a usage reader. Only a current authenticated
 * owner can provide a snapshot; invalidatedAt optionally fences same-owner
 * responses observed before a known revocation. All times are epoch ms. */
export function currentProviderUsage(
  provider: UsageProvider,
  currentOwner?: ProviderUsageOwner,
  snapshot?: ProviderUsageSnapshot,
  now = Date.now(),
  invalidatedAt?: number,
) {
  if (
    currentOwner?.provider !== provider ||
    currentOwner[usageOwner] !== true ||
    snapshot?.owner !== currentOwner ||
    snapshot.status === 'invalidated'
  )
    return;
  if (snapshot.status !== 'ready') return snapshot;
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(snapshot.observedAt) ||
    !Number.isSafeInteger(snapshot.validUntil) ||
    snapshot.observedAt < 0 ||
    snapshot.observedAt > now ||
    snapshot.validUntil <= now ||
    (invalidatedAt !== undefined &&
      (!Number.isSafeInteger(invalidatedAt) ||
        snapshot.observedAt <= invalidatedAt))
  )
    return;
  return snapshot;
}

export function providerUsageNextExpiry(
  snapshot: ReturnType<typeof currentProviderUsage>,
  now: number,
) {
  if (snapshot?.status !== 'ready') return;
  const resets =
    snapshot.kind === 'chatgpt_windows'
      ? [snapshot.fiveHour, snapshot.weekly].flatMap(window => {
          const reset =
            window?.status === 'available'
              ? validResetTime(window.resetsAt)?.getTime()
              : undefined;
          return reset !== undefined && reset > now ? [reset] : [];
        })
      : [];
  return Math.min(snapshot.validUntil, ...resets);
}

/** Reject nonexistent calendar days instead of Date's implicit rollover. */
function validResetTime(timestamp: string | undefined) {
  const day =
    typeof timestamp === 'string'
      ? /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(
          timestamp,
        )?.[1]
      : undefined;
  if (!day || !timestamp) return;
  const midnight = new Date(day + 'T00:00:00.000Z');
  const resetsAt = new Date(timestamp);
  if (
    Number.isFinite(midnight.getTime()) &&
    midnight.toISOString().slice(0, 10) === day &&
    Number.isFinite(resetsAt.getTime())
  )
    return resetsAt;
}

function windowValue(
  window: KnownWindow | ShortWindow | undefined,
  now: number,
): WindowValue | undefined {
  if (
    window?.status !== 'available' ||
    !Number.isFinite(window.usedPercent) ||
    window.usedPercent < 0 ||
    window.usedPercent > 100
  )
    return;
  const resetsAt = validResetTime(window.resetsAt);
  if (resetsAt && resetsAt.getTime() <= now) return;
  return {
    remaining: 100 - window.usedPercent,
    ...(resetsAt ? { resetsAt } : {}),
  };
}

function validAmount(
  value: CreditGrantAmount | undefined,
): value is CreditGrantAmount {
  return Boolean(
    value &&
    value.evidence === 'provider_credit_grant' &&
    typeof value.grant === 'string' &&
    value.grant.trim() &&
    typeof value.period === 'string' &&
    value.period.trim() &&
    Number.isFinite(value.value) &&
    value.value >= 0 &&
    (value.unit === 'credits'
      ? value.currency === undefined
      : value.unit === 'currency' && /^[A-Z]{3}$/.test(value.currency ?? '')),
  );
}

export function providerUsageMeters(
  provider: UsageProvider,
  currentOwner?: ProviderUsageOwner,
  snapshot?: ProviderUsageSnapshot,
  now = Date.now(),
  invalidatedAt?: number,
): readonly UsageMeter[] {
  const current = currentProviderUsage(
    provider,
    currentOwner,
    snapshot,
    now,
    invalidatedAt,
  );
  if (provider === 'chatgpt') {
    const usage =
      current?.status === 'ready' && current.kind === 'chatgpt_windows'
        ? current
        : undefined;
    return [
      ...(usage?.fiveHour?.status === 'not_applicable'
        ? []
        : [
            {
              key: 'fiveHour' as const,
              value: windowValue(usage?.fiveHour, now),
            },
          ]),
      { key: 'weekly', value: windowValue(usage?.weekly, now) },
    ];
  }
  const usage =
    current?.status === 'ready' && current.kind === 'credit_grant'
      ? current
      : undefined;
  const used = usage?.used;
  const maximum = usage?.maximum;
  const amounts =
    validAmount(used) &&
    validAmount(maximum) &&
    maximum.value > 0 &&
    used.value <= maximum.value &&
    used.unit === maximum.unit &&
    used.currency === maximum.currency &&
    used.grant === maximum.grant &&
    used.period === maximum.period
      ? { used, maximum }
      : undefined;
  return [{ key: 'billing', amounts }];
}
