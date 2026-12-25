import {
  createProviderUsageOwner,
  providerUsageMeters,
  type ProviderUsageSnapshot,
} from '../providerUsage';

const a = createProviderUsageOwner('chatgpt');
const b = createProviderUsageOwner('chatgpt');
const rowsWithoutValues = [{ key: 'fiveHour' }, { key: 'weekly' }];
const weekly = {
  status: 'available',
  usedPercent: 12,
  resetsAt: '2035-06-08T08:30:00Z',
} as const;
const snapshot = {
  owner: a,
  status: 'ready',
  observedAt: Date.now() - 60_000,
  validUntil: Date.now() + 600_000,
  kind: 'chatgpt_windows',
  fiveHour: { status: 'not_applicable' },
  weekly,
} as const satisfies ProviderUsageSnapshot;

test('unknown and failed windows stay visible; unrelated, rotated and signed-out owners cannot hide them', () => {
  expect(providerUsageMeters('chatgpt', a)).toEqual(rowsWithoutValues);
  for (const status of ['loading', 'unavailable', 'failed'] as const)
    expect(providerUsageMeters('chatgpt', a, { owner: a, status })).toEqual(
      rowsWithoutValues,
    );
  for (const currentOwner of [
    b,
    createProviderUsageOwner('chatgpt'),
    undefined,
  ])
    expect(providerUsageMeters('chatgpt', currentOwner, snapshot)).toEqual(
      rowsWithoutValues,
    );
  expect(
    providerUsageMeters('chatgpt', a, { ...snapshot, fiveHour: undefined })[0],
  ).toEqual({ key: 'fiveHour' });
});

test('only the current explicit absence hides a window; real remaining zero and reset are shown', () => {
  expect(providerUsageMeters('chatgpt', a, snapshot)).toEqual([
    {
      key: 'weekly',
      value: { remaining: 88, resetsAt: new Date(weekly.resetsAt) },
    },
  ]);
  expect(
    providerUsageMeters('chatgpt', a, {
      ...snapshot,
      weekly: { ...weekly, usedPercent: 100, resetsAt: '2035-02-30T08:30:00Z' },
    }),
  ).toEqual([{ key: 'weekly', value: { remaining: 0 } }]);
});

test.each(['openai-api', 'anthropic-api', 'gemini-api'] as const)(
  'only an exact authoritative %s grant pair shows used / maximum',
  provider => {
    const owner = createProviderUsageOwner(provider);
    const used = {
      evidence: 'provider_credit_grant',
      unit: 'credits',
      grant: 'matching-verified-grant',
      period: 'period',
      value: 2,
    } as const;
    const maximum = { ...used, value: 10 };
    const sample = {
      owner,
      status: 'ready',
      observedAt: Date.now() - 60_000,
      validUntil: Date.now() + 600_000,
      kind: 'credit_grant',
      used,
    } as const;

    expect(
      providerUsageMeters(provider, owner, { ...sample, maximum }),
    ).toEqual([{ key: 'billing', amounts: { used, maximum } }]);
    expect(providerUsageMeters(provider, owner, sample)).toEqual([
      { key: 'billing' },
    ]);
    expect(
      providerUsageMeters(provider, createProviderUsageOwner(provider), {
        ...sample,
        maximum,
      }),
    ).toEqual([{ key: 'billing' }]);
    for (const wrong of [
      { ...maximum, grant: 'another-grant' },
      { ...maximum, period: 'another-period' },
      { ...maximum, value: 0 },
      { ...maximum, value: 1 },
      { ...maximum, value: NaN },
      { ...maximum, unit: 'currency' as const, currency: 'USD' },
    ]) {
      expect(
        providerUsageMeters(provider, owner, { ...sample, maximum: wrong }),
      ).toEqual([{ key: 'billing' }]);
    }
  },
);

test('reset, expiration and observed invalidation retire cached readings', () => {
  const now = Date.parse('2035-06-08T08:30:00Z');
  const value = { ...snapshot, observedAt: now - 1000, validUntil: now + 1000 };
  expect(providerUsageMeters('chatgpt', a, value, now)).toEqual([
    { key: 'weekly' },
  ]);
  expect(providerUsageMeters('chatgpt', a, value, now + 1000)).toEqual(
    rowsWithoutValues,
  );
  expect(
    providerUsageMeters('chatgpt', a, value, now - 1, value.observedAt),
  ).toEqual(rowsWithoutValues);
});

test('a newer same-owner read must be observed after the invalidation fence', () => {
  const now = Date.parse('2035-06-08T08:00:00Z');
  const old = { ...snapshot, observedAt: now - 10, validUntil: now + 1000 };
  expect(providerUsageMeters('chatgpt', a, old, now, now - 5)).toEqual(
    rowsWithoutValues,
  );
  expect(
    providerUsageMeters('chatgpt', a, { owner: a, status: 'invalidated' }, now),
  ).toEqual(rowsWithoutValues);
  expect(
    providerUsageMeters(
      'chatgpt',
      a,
      { ...old, observedAt: now },
      now,
      now - 5,
    )[0]?.key,
  ).toBe('weekly');
});
