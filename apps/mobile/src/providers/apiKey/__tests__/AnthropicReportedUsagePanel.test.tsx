import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { useApiKeyRouteActions } from '../useApiKeyRouteActions';
import type { NavigationRouteOwnership } from '../../../navigation/navigationRouteContracts';
import { AnthropicReportedUsagePanel } from '../AnthropicReportedUsagePanel';
import { formatDateTime } from '../../../i18n';
import { installDisplayTransitions } from '../../../../test-support/displayTransitions';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';

const organizationId = '12345678-1234-5678-1234-567812345678';
const workspaceId = 'wrkspc_default';
const now = Date.parse('2026-12-24T04:00:00Z');
const descriptor = apiKeyProviders.find(item => item.id === 'anthropic-api')!;
const row = {
  group: { workspace_id: workspaceId, product: 'messages_api' },
  starting_at: '2026-12-01T00:00:00Z',
  ending_at: '2026-12-24T04:00:00Z',
};
const response = (data: unknown[]) => ({
  status: 200,
  accountIdentity: { organizationId },
  json: {
    data,
    has_more: false,
    next_page: null,
    data_refreshed_at: '2026-12-24T03:00:00Z',
  },
});
const makeTransport = (costReply?: ApiHttpResponse) =>
  jest.fn(async (request: ApiHttpRequest): Promise<ApiHttpResponse> => {
    if (request.url.includes('/models?'))
      return {
        status: 200,
        json: { data: [], has_more: false },
        accountIdentity: { organizationId, workspaceId },
      };
    return request.url.includes('/usage?')
      ? response([{ ...row, usage: { total_tokens: 321, requests: 4 } }])
      : (costReply ??
          response([
            { ...row, cost: { amount: '123.450000', currency: 'USD' } },
          ]));
  });

function Panel(props: {
  store: ReturnType<typeof createApiKeyCredentialStore>;
  transport: ReturnType<typeof makeTransport>;
  ownership?: NavigationRouteOwnership;
}) {
  const routeActions = useApiKeyRouteActions(true, props.ownership);
  return (
    <AnthropicReportedUsagePanel
      store={props.store}
      transport={props.transport}
      routeActions={routeActions}
    />
  );
}

const exerciseTransitions = installDisplayTransitions();
const notChecked = '아직 실제 비용을 확인하지 않았어요.';
const checking = '실제 비용을 확인하고 있어요.';
const refused = '제공자가 비용 조회를 허용하지 않았어요.';
const failed = '실제 비용을 불러오지 못했어요.';
const costText = '크레딧 적용 전 비용 USD 1.23450000';
const at = (time: string | number) => formatDateTime(new Date(time));
const periodText = `${at('2026-12-01T00:00:00Z')} ~ ${at('2026-12-24T04:00:00Z')}`;
const noData = `${periodText} 기간에는 제공자가 알려 준 비용이 없어요.`;
const refusedReply: ApiHttpResponse = { status: 403, json: {} };
const emptyReply: ApiHttpResponse = {
  status: 200,
  accountIdentity: { organizationId },
  json: { data: [], has_more: false, next_page: null, data_refreshed_at: null },
};

/** Every visible line in reading order, without the action label. */
const panelTexts = () =>
  within(screen.getByTestId('provider-reported-usage'))
    .getAllByText(/./)
    .map(node => String(node.props.children))
    .filter(text => !/^실제 비용 (다시 )?확인$/.test(text));
const heading = [
  '실제 API 비용',
  '기본 워크스페이스의 Messages API 비용이에요.',
];
const reportedLines = [
  ...heading,
  periodText,
  `${at(now)}에 확인`,
  costText,
  `제공자 집계 갱신: ${at('2026-12-24T03:00:00Z')}`,
  '아직 집계되지 않은 시간이 있어요.',
];
const action = () => screen.getByTestId('provider-reported-usage-refresh');

async function openPanel(transport: ReturnType<typeof makeTransport>) {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  await render(<Panel store={store} transport={transport} />);
  await screen.findByTestId('provider-reported-usage');
  return store;
}

/** Holds the next request until the test releases it. */
function holdNext(transport: ReturnType<typeof makeTransport>) {
  let release!: (value: ApiHttpResponse) => void;
  transport.mockImplementationOnce(
    () => new Promise<ApiHttpResponse>(resolve => (release = resolve)),
  );
  return (value: ApiHttpResponse) => act(async () => release(value));
}
const identityReply: ApiHttpResponse = {
  status: 200,
  json: { data: [], has_more: false },
  accountIdentity: { organizationId, workspaceId },
};

beforeEach(() => {
  mockKeychain.items.clear();
  jest.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(() => jest.restoreAllMocks());

test('one existing connection displays cost, not token or request counts, on refresh and retires them on key replacement', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  const transport = makeTransport();
  await render(<Panel store={store} transport={transport} />);
  const button = await screen.findByTestId('provider-reported-usage-refresh');
  expect(transport).not.toHaveBeenCalled();
  await fireEvent.press(button);
  await waitFor(() =>
    expect(
      screen.getByText('크레딧 적용 전 비용 USD 1.23450000'),
    ).toBeVisible(),
  );
  expect(screen.queryByText('요청 4건')).toBeNull();
  expect(screen.queryByText('토큰 321개')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(3);
  await act(async () => {
    await store.saveKey('synthetic-new');
  });
  expect(screen.queryByText('크레딧 적용 전 비용 USD 1.23450000')).toBeNull();
  expect(screen.queryByTestId('provider-reported-usage-refresh')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(3);
});

test('retained route departure aborts pending refresh and a late response never resumes or replaces last result', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  const listeners = new Set<() => void>();
  let current = true;
  const ownership: NavigationRouteOwnership = {
    isCurrent: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const transport = makeTransport();
  await render(
    <Panel store={store} transport={transport} ownership={ownership} />,
  );
  const button = await screen.findByTestId('provider-reported-usage-refresh');
  await fireEvent.press(button);
  await waitFor(() =>
    expect(
      screen.getByText('크레딧 적용 전 비용 USD 1.23450000'),
    ).toBeVisible(),
  );
  let release: ((value: ApiHttpResponse) => void) | undefined;
  transport.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      }),
  );
  await fireEvent.press(button);
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(4));
  await act(async () => {
    current = false;
    listeners.forEach(listener => listener());
    current = true;
    listeners.forEach(listener => listener());
    release?.({
      status: 200,
      json: { data: [], has_more: false },
      accountIdentity: { organizationId, workspaceId },
    });
  });
  expect(screen.getByText('크레딧 적용 전 비용 USD 1.23450000')).toBeVisible();
  expect(transport).toHaveBeenCalledTimes(4);
});

test.each([
  ['a reported cost', undefined, reportedLines],
  ['a refused read', refusedReply, [...heading, refused, `${at(now)}에 확인`]],
  ['an empty period', emptyReply, [...heading, noData, `${at(now)}에 확인`]],
  ['a server failure', { status: 500, json: {} }, [...heading, failed]],
] as const)(
  'the first check moves from not checked through checking to %s',
  async (_name, reply, settled) => {
    const transport = makeTransport(reply);
    await openPanel(transport);
    expect(panelTexts()).toEqual([...heading, notChecked]);
    expect(action()).toHaveAccessibleName('실제 비용 확인');
    expect(transport).not.toHaveBeenCalled();

    const release = holdNext(transport);
    await fireEvent.press(action());
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    expect(panelTexts()).toEqual([...heading, checking]);
    expect(action()).toHaveAccessibleName('실제 비용 확인');
    expect(action()).toBeBusy();
    expect(action()).toBeDisabled();

    await release(identityReply);
    await waitFor(() => expect(panelTexts()).toEqual([...settled]));
    expect(action()).toHaveAccessibleName('실제 비용 다시 확인');
    expect(action()).not.toBeBusy();
    // Token and request counts never stand in for a cost.
    expect(screen.queryByText('요청 4건')).toBeNull();
    expect(screen.queryByText('토큰 321개')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  },
);

test('a network failure on the first check is a failed check, not a refusal', async () => {
  const transport = makeTransport();
  transport.mockRejectedValue(new Error('offline'));
  await openPanel(transport);
  expect(panelTexts()).toEqual([...heading, notChecked]);
  await fireEvent.press(action());
  await waitFor(() => expect(panelTexts()).toEqual([...heading, failed]));
});

test.each([
  ['network failure', undefined, failed],
  ['refused read', refusedReply, refused],
  ['empty period', emptyReply, noData],
] as const)(
  'a %s after a success keeps the earlier cost, period and time beside the new state',
  async (_name, reply, state) => {
    const transport = makeTransport();
    await openPanel(transport);
    await fireEvent.press(action());
    await waitFor(() => expect(panelTexts()).toEqual(reportedLines));

    // A later check time must not replace the time of the retained cost.
    jest.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    const next = makeTransport(reply).getMockImplementation()!;
    transport.mockImplementation(
      reply ? next : () => Promise.reject(new Error('offline')),
    );
    const release = holdNext(transport);
    await fireEvent.press(action());
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(4));
    expect(panelTexts()).toEqual([...reportedLines, checking]);
    expect(action()).toBeBusy();

    await release(identityReply);
    await waitFor(() =>
      expect(panelTexts()).toEqual([...reportedLines, state]),
    );
    expect(action()).toHaveAccessibleName('실제 비용 다시 확인');

    await exerciseTransitions(() =>
      expect(panelTexts()).toEqual([...reportedLines, state]),
    );

    // A later success replaces both the retained cost and the state beside it.
    transport.mockImplementation(makeTransport().getMockImplementation()!);
    await fireEvent.press(action());
    await waitFor(() =>
      expect(panelTexts()).toEqual(
        reportedLines.map(line =>
          line === `${at(now)}에 확인` ? `${at(now + 60_000)}에 확인` : line,
        ),
      ),
    );
  },
);

test('a key replaced during a check shows nothing from the old key', async () => {
  const transport = makeTransport();
  const store = await openPanel(transport);
  await fireEvent.press(action());
  await waitFor(() => expect(panelTexts()).toEqual(reportedLines));

  const release = holdNext(transport);
  await fireEvent.press(action());
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(4));
  await act(async () => {
    await store.saveKey('synthetic-next', { organizationId, workspaceId });
  });
  await waitFor(() => expect(panelTexts()).toEqual([...heading, notChecked]));
  await release(identityReply);
  expect(panelTexts()).toEqual([...heading, notChecked]);
  expect(action()).toHaveAccessibleName('실제 비용 확인');
  expect(action()).not.toBeBusy();
  expect(transport).toHaveBeenCalledTimes(4);
});

test('app transitions keep the not checked and checking states without a new read', async () => {
  const transport = makeTransport();
  await openPanel(transport);
  await exerciseTransitions(() =>
    expect(panelTexts()).toEqual([...heading, notChecked]),
  );
  expect(transport).not.toHaveBeenCalled();
  const release = holdNext(transport);
  await fireEvent.press(action());
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
  await exerciseTransitions(() =>
    expect(panelTexts()).toEqual([...heading, checking]),
  );
  expect(transport).toHaveBeenCalledTimes(1);
  await release(identityReply);
  await waitFor(() => expect(panelTexts()).toEqual(reportedLines));
});
