import {
  readAnthropicOrganizationAnalyticsAggregate,
  validPeriod,
} from '../anthropicOrganizationAnalyticsRead';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';

const scope = {
  kind: 'workspace',
  organizationId: '12345678-1234-5678-1234-567812345678',
  workspaceId: 'wrkspc_default',
  product: 'messages_api',
} as const;
const period = {
  startingAt: '2026-11-01T00:00:00Z',
  endingAt: '2026-12-01T00:00:00Z',
};
const now = () => Date.parse('2026-12-24T04:00:00Z');
const complete = '2026-12-02T00:00:00Z';
const partial = '2026-11-30T12:00:00Z';
const identity = { organizationId: scope.organizationId };
const row = {
  starting_at: period.startingAt,
  ending_at: period.endingAt,
  group: {
    organization_id: null,
    workspace_id: scope.workspaceId,
    product: scope.product,
  },
};
const usage = { ...row, usage: { total_tokens: 0, requests: 0 } };
const cost = {
  ...row,
  cost: { amount: '123.450000', list_amount: '999.000000', currency: 'USD' },
};

function page(
  data: unknown[],
  data_refreshed_at: string | null = complete,
  next_page: string | null = null,
): ApiHttpResponse {
  return {
    status: 200,
    accountIdentity: identity,
    json: { data, data_refreshed_at, has_more: next_page !== null, next_page },
  };
}

function read(kind: 'usage' | 'cost', ...pages: ApiHttpResponse[]) {
  const transport = jest.fn(async (_request: ApiHttpRequest) => {
    const response = pages.shift();
    if (!response) throw new Error('Unexpected additional page');
    return response;
  });
  const result = readAnthropicOrganizationAnalyticsAggregate({
    kind,
    scope,
    period,
    key: 'synthetic-key',
    transport,
    current: () => true,
    signal: new AbortController().signal,
    now,
  });
  return { result, transport };
}

test('same-watermark pagination retains fixed scope and explicit zero, not a missing row', async () => {
  const run = read('usage', page([], complete, 'cursor'), page([usage]));
  expect(await run.result).toEqual({
    kind: 'usage',
    status: 'available',
    metrics: [
      { kind: 'tokens', amount: '0', unit: 'count' },
      { kind: 'requests', amount: '0', unit: 'count' },
    ],
    dataRefreshedAt: complete,
    partial: false,
  });
  const [first, next] = run.transport.mock.calls.map(([r]) => r);
  expect(run.transport).toHaveBeenCalledTimes(2);
  const query = new URL(next!.url);
  expect(query.searchParams.get('page')).toBe('cursor');
  query.searchParams.delete('page');
  expect(query.href).toBe(first!.url);
  expect(next!.headers).toEqual(first!.headers);
  expect(await read('usage', page([])).result).toEqual({
    kind: 'usage',
    status: 'unavailable',
    reason: 'no_data',
  });
  expect(await read('usage', page([], null)).result).toEqual({
    kind: 'usage',
    status: 'unavailable',
    reason: 'no_data',
  });
});

test('a partial provider watermark is not the current ending time and must not be fabricated as complete', async () => {
  expect(await read('usage', page([usage], partial)).result).toMatchObject({
    status: 'available',
    dataRefreshedAt: partial,
    partial: true,
  });
});

test.each([
  ['changed watermark to null', [page([], complete, 'cursor'), page([], null)]],
  ['changed watermark', [page([], complete, 'cursor'), page([usage], partial)]],
  ['duplicate aggregate', [page([usage], complete, 'cursor'), page([usage])]],
  [
    'duplicate cursor',
    [page([], complete, 'cursor'), page([], complete, 'cursor')],
  ],
  ['malformed watermark', [page([usage], '2026-11-31T12:00:00Z')]],
  ['future watermark', [page([usage], '2026-12-24T04:00:01Z')]],
  ['missing watermark with data', [page([usage], null)]],
  [
    'foreign period',
    [page([{ ...usage, starting_at: '2026-11-02T00:00:00Z' }])],
  ],
  [
    'malformed period',
    [page([{ ...usage, ending_at: '2026-11-31T00:00:00Z' }])],
  ],
  [
    'malformed pagination',
    [
      {
        ...page([usage]),
        json: {
          data: [usage],
          has_more: false,
          next_page: 'unexpected',
          data_refreshed_at: complete,
        },
      },
    ],
  ],
  ['rejected request', [{ status: 400, json: {} }]],
  ['expired cursor', [page([], complete, 'cursor'), { status: 410, json: {} }]],
] as const)('does not publish partial counts for %s', async (_label, pages) => {
  const run = read('usage', ...pages);
  expect(await run.result).toEqual({ kind: 'usage', status: 'failed' });
  expect(run.transport.mock.calls.length).toBeLessThanOrEqual(pages.length);
});

test.each([
  { organizationId: 'ffffffff-1234-5678-1234-567812345678' },
  { organizationId: scope.organizationId, workspaceId: scope.workspaceId },
  undefined,
])(
  'does not publish an earlier valid row after a foreign or missing page identity',
  async accountIdentity => {
    const run = read('usage', page([usage], complete, 'cursor'), {
      ...page([]),
      accountIdentity,
    });
    expect(await run.result).toBeUndefined();
  },
);

test.each([
  { ...row.group, organization_id: 'ffffffff-1234-5678-1234-567812345678' },
  { ...row.group, workspace_id: 'wrkspc_foreign' },
  { ...row.group, workspace_id: null },
  { ...row.group, product: 'chat' },
])('does not accept an out-of-scope grouped row', async group => {
  expect(
    await read('usage', page([{ ...usage, group }])).result,
  ).toBeUndefined();
});

test.each([
  { startingAt: '2025-12-31T00:00:00Z', endingAt: period.endingAt },
  { startingAt: '2026-11-31T00:00:00Z', endingAt: period.endingAt },
  { startingAt: '2026-11-01T00:01:00Z', endingAt: period.endingAt },
  { startingAt: period.startingAt, endingAt: period.startingAt },
  { startingAt: period.endingAt, endingAt: period.startingAt },
  { startingAt: period.startingAt, endingAt: '2026-12-03T00:00:00Z' },
  { startingAt: '2026-12-24T03:00:00Z', endingAt: '2026-12-24T05:00:00Z' },
])('rejects invalid reporting range before a provider read', invalid => {
  expect(validPeriod(invalid, now())).toBe(false);
});
test('an exact 31-day range with UTC-equivalent offset bounds is valid', () => {
  expect(
    validPeriod(
      {
        startingAt: '2026-11-01T01:00:00+01:00',
        endingAt: '2026-12-02T01:00:00+01:00',
      },
      now(),
    ),
  ).toBe(true);
});

test('provider pre-credit amount is decimal USD, not list cost or a credit grant', async () => {
  const result = await read('cost', page([cost])).result;
  expect(result).toEqual({
    kind: 'cost',
    status: 'available',
    metrics: [
      {
        kind: 'cost_before_credits',
        amount: '1.23450000',
        unit: 'currency',
        currency: 'USD',
      },
    ],
    dataRefreshedAt: complete,
    partial: false,
  });
  expect(
    await read(
      'cost',
      page([{ ...cost, cost: { amount: '0.000000', currency: 'USD' } }]),
    ).result,
  ).toMatchObject({
    metrics: [{ amount: '0.00000000', kind: 'cost_before_credits' }],
  });
});

test('valid RFC 3339 sub-millisecond watermark must not erase provider-reported measurements', async () => {
  const watermark = '2026-12-02T00:00:00.123456Z';
  expect(await read('usage', page([usage], watermark)).result).toMatchObject({
    status: 'available',
    dataRefreshedAt: watermark,
  });
});

test('sub-millisecond watermarks that differ are not the same reporting snapshot', async () => {
  const first = '2026-12-02T00:00:00.123456Z';
  const second = '2026-12-02T00:00:00.123457Z';
  expect(
    await read('usage', page([], first, 'cursor'), page([usage], second))
      .result,
  ).toEqual({
    kind: 'usage',
    status: 'failed',
  });
});
