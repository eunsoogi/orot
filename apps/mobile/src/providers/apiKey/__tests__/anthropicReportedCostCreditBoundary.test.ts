import {
  createProviderUsageOwner,
  providerUsageMeters,
  type ProviderUsageSnapshot,
} from '../../providerUsage';

const now = () => Date.parse('2026-12-24T04:00:00Z');

test('provider-reported cost never supplies a credit-grant amount', () => {
  const owner = createProviderUsageOwner('anthropic-api');
  const snapshot = {
    owner,
    status: 'ready',
    kind: 'credit_grant',
    observedAt: now(),
    validUntil: now() + 1000,
    used: {
      evidence: 'provider_credit_grant',
      value: 1,
      unit: 'currency',
      currency: 'USD',
      grant: 'grant-a',
      period: 'period-a',
    },
    maximum: {
      evidence: 'provider_credit_grant',
      value: 5,
      unit: 'currency',
      currency: 'USD',
      grant: 'grant-a',
      period: 'period-a',
    },
  } as const satisfies ProviderUsageSnapshot;
  expect(providerUsageMeters('anthropic-api', owner, snapshot, now())).toEqual([
    {
      key: 'billing',
      amounts: { used: snapshot.used, maximum: snapshot.maximum },
    },
  ]);
  const notGrant = {
    ...snapshot,
    used: { ...snapshot.used, evidence: 'cost_before_credits' },
  } as unknown as ProviderUsageSnapshot;
  expect(providerUsageMeters('anthropic-api', owner, notGrant, now())).toEqual([
    { key: 'billing', amounts: undefined },
  ]);
});
