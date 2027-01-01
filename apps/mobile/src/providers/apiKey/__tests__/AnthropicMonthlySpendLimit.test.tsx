import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import {
  action,
  makeTransport,
  now,
  openPanel,
  organizationId,
  workspaceId,
} from '../testSupport/reportedCostPanelFixture';
import { readAnthropicMonthlySpendLimit } from '../anthropicMonthlySpendLimit';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';

const spendLimit = {
  type: 'spend_limit',
  id: 'spl_synthetic',
  amount: '50000',
  currency: 'USD',
  period: 'monthly',
  is_enabled: true,
  scope: { type: 'workspace', workspace_id: workspaceId },
  auto_raise: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};
const reply = (data: unknown[]): ApiHttpResponse => ({
  status: 200,
  accountIdentity: { organizationId },
  json: { data, next_page: null },
});
const transportWithLimit = (limitReply: ApiHttpResponse) => {
  const transport = makeTransport();
  const previous = transport.getMockImplementation()!;
  transport.mockImplementation((request, signal) =>
    request.url.includes('/spend_limits?')
      ? Promise.resolve(limitReply)
      : previous(request, signal),
  );
  return transport;
};
beforeEach(() => {
  mockKeychain.items.clear();
  jest.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(() => jest.restoreAllMocks());

test('the same existing key reads and shows the exact workspace monthly cap without a credit ratio', async () => {
  const transport = transportWithLimit(reply([spendLimit]));
  await openPanel(transport);
  expect(transport).not.toHaveBeenCalled();
  await fireEvent.press(action());
  await waitFor(() => expect(screen.getByText('USD 500.00')).toBeVisible());
  expect(screen.getByText('크레딧 적용 전 비용 USD 1.23450000')).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
  const calls = transport.mock.calls.filter(([request]) =>
    request.url.includes('/spend_limits?'),
  );
  expect(calls).toHaveLength(1);
  const [request] = calls[0]!;
  const url = new URL(request.url);
  expect(url.origin + url.pathname).toBe(
    'https://api.anthropic.com/v1/organizations/spend_limits',
  );
  expect(url.searchParams.getAll('scope_type[]')).toEqual(['workspace']);
  expect(url.searchParams.get('workspace_id')).toBe(workspaceId);
  expect(request.method).toBe('GET');
  expect(request.headers).toEqual(
    expect.objectContaining({
      authorization: 'Bearer synthetic-key',
      'anthropic-beta': 'spend-limit-reads-2026-09-26',
    }),
  );
  expect(request.body).toBeUndefined();
});

test.each([
  [
    reply([{ ...spendLimit, amount: null }]),
    '워크스페이스에 별도 월간 지출 한도가 설정되지 않았어요.',
  ],
  [reply([]), '제공자가 월간 지출 한도를 알려 주지 않았어요.'],
  [{ status: 403, json: {} }, '현재 연결로 월간 지출 한도를 조회할 수 없어요.'],
  [
    reply([
      {
        ...spendLimit,
        scope: { type: 'workspace', workspace_id: 'wrkspc_foreign' },
      },
    ]),
    '월간 지출 한도를 불러오지 못했어요.',
  ],
] as const)(
  'keeps confirmed absence, unknown, denied and foreign response distinct (%#)',
  async (answer, notice) => {
    await openPanel(transportWithLimit(answer));
    await fireEvent.press(action());
    await waitFor(() => expect(screen.getByText(notice)).toBeVisible());
    expect(screen.queryByText('USD 500.00')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  },
);

test('an old cap cannot survive account replacement during its refresh', async () => {
  const transport = transportWithLimit(reply([spendLimit]));
  const store = await openPanel(transport);
  await fireEvent.press(action());
  await waitFor(() => expect(screen.getByText('USD 500.00')).toBeVisible());
  const previous = transport.getMockImplementation()!;
  let finish!: (value: ApiHttpResponse) => void;
  transport.mockImplementation((request, signal) =>
    request.url.includes('/spend_limits?')
      ? new Promise(resolve => {
          finish = resolve;
        })
      : previous(request, signal),
  );
  await fireEvent.press(action());
  await waitFor(() => expect(finish).toBeDefined());
  await act(async () => {
    await store.saveKey('synthetic-next', { organizationId, workspaceId });
  });
  await act(async () => finish(reply([spendLimit])));
  expect(screen.queryByText('USD 500.00')).toBeNull();
});

test('a failed new cap read removes the amount, not the same-owner verified cost', async () => {
  const transport = transportWithLimit(reply([spendLimit]));
  await openPanel(transport);
  await fireEvent.press(action());
  await waitFor(() => expect(screen.getByText('USD 500.00')).toBeVisible());
  const previous = transport.getMockImplementation()!;
  transport.mockImplementation((request, signal) =>
    request.url.includes('/spend_limits?')
      ? Promise.resolve({ status: 403, json: {} })
      : previous(request, signal),
  );
  await fireEvent.press(action());
  await waitFor(() =>
    expect(
      screen.getByText('현재 연결로 월간 지출 한도를 조회할 수 없어요.'),
    ).toBeVisible(),
  );
  expect(screen.queryByText('USD 500.00')).toBeNull();
  expect(screen.getByText('크레딧 적용 전 비용 USD 1.23450000')).toBeVisible();
});

const readWith = (
  transport: Parameters<typeof readAnthropicMonthlySpendLimit>[0]['transport'],
) =>
  readAnthropicMonthlySpendLimit({
    scope: {
      kind: 'workspace',
      organizationId,
      workspaceId,
      product: 'messages_api',
    },
    key: 'synthetic-key',
    transport,
    current: () => true,
    signal: new AbortController().signal,
  });

test.each([
  [
    { ...spendLimit, amount: '0' },
    { status: 'available', amount: '0.00', currency: 'USD' },
  ],
  [
    { ...spendLimit, amount: '900719925474099312345' },
    { status: 'available', amount: '9007199254740993123.45', currency: 'USD' },
  ],
  [
    { ...spendLimit, currency: 'JPY', amount: '500' },
    { status: 'available', amount: '500', currency: 'JPY' },
  ],
  [{ ...spendLimit, amount: '-1' }, { status: 'failed' }],
  [{ ...spendLimit, period: 'daily' }, { status: 'failed' }],
])(
  'validates exact integer minor units and monthly period (%#)',
  async (row, expected) => {
    expect(await readWith(async () => reply([row]))).toEqual(expected);
  },
);

test('all pages must preserve exact organization/scope and one cap; reject a replayed cursor', async () => {
  const first = {
    ...reply([]),
    json: { data: [], next_page: 'cursor-opaque&value' },
  };
  const transport = jest
    .fn(
      async (
        _request: ApiHttpRequest,
        _signal?: AbortSignal,
      ): Promise<ApiHttpResponse> => first,
    )
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(reply([spendLimit]));
  expect(await readWith(transport)).toEqual({
    status: 'available',
    amount: '500.00',
    currency: 'USD',
  });
  const url = new URL(transport.mock.calls[1]![0].url);
  expect(url.searchParams.get('page')).toBe('cursor-opaque&value');
  expect(url.searchParams.get('workspace_id')).toBe(workspaceId);
  expect(url.searchParams.getAll('scope_type[]')).toEqual(['workspace']);
  expect(await readWith(jest.fn().mockResolvedValue(first))).toEqual({
    status: 'failed',
  });
  expect(
    await readWith(async () => ({
      ...reply([spendLimit]),
      accountIdentity: { organizationId: 'foreign-organization' },
    })),
  ).toEqual({ status: 'failed' });
  expect(await readWith(async () => reply([spendLimit, spendLimit]))).toEqual({
    status: 'failed',
  });
});
