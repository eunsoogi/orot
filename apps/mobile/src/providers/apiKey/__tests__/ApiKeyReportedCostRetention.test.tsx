import { pairRows } from '../../../../test-support/pairRows';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { installDisplayTransitions } from '../../../../test-support/displayTransitions';
import { deferred } from '../../../../test-support/deferred';
import { ApiConnectionError } from '../apiKeyHttp';
import {
  action,
  at,
  emptyReply,
  heading,
  holdNext,
  identityReply,
  makeTransport,
  noData,
  notChecked,
  now,
  openPanel,
  panelTexts,
  refused,
  refusedReply,
  reportedLines,
  failed,
} from '../testSupport/reportedCostPanelFixture';
import type { ApiHttpResponse } from '../apiKeyProviderTypes';
import { workspaceConnectionReplies } from '../testSupport/anthropicWorkspaceDispatchFixture';
const exerciseTransitions = installDisplayTransitions();
const usage = () => screen.getByTestId('provider-usage-section');
const replace = async () => {
  await fireEvent.press(screen.getByTestId('anthropic-api-edit'));
  await fireEvent.changeText(
    screen.getByTestId('anthropic-api-key'),
    'synthetic-replacement',
  );
  await fireEvent.press(screen.getByTestId('anthropic-api-connect'));
};

beforeEach(() => {
  mockKeychain.items.clear();
  jest.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(() => jest.restoreAllMocks());
async function openReportedAccount() {
  const transport = makeTransport();
  const store = await openPanel(transport, true);
  const before = await store.consentCredential();
  await fireEvent.press(action());
  await waitFor(() => expect(panelTexts()).toEqual(reportedLines));
  return { transport, store, before };
}
const states = [
  ['reported', undefined, reportedLines],
  ['refused', refusedReply, [...heading, refused, `${at(now)}에 확인`]],
  ['no data', emptyReply, [...heading, noData, `${at(now)}에 확인`]],
  ['failed', { status: 500, json: {} }, [...heading, failed]],
] as const;

test.each(
  pairRows(states, [false, true]).map(
    ([[state, reply, lines], offline]) =>
      [state, offline, reply, lines] as const,
  ),
)(
  'retains %s while a replacement fails (network=%s)',
  async (_state, offline, reply, lines) => {
    const transport = makeTransport(reply);
    const store = await openPanel(transport, true);
    const credential = await store.consentCredential();
    await fireEvent.press(action());
    await waitFor(() => expect(panelTexts()).toEqual([...lines]));
    const settled = transport.mock.calls.length;

    const held = deferred<ApiHttpResponse>();
    transport.mockImplementationOnce(async () => {
      const value = await held.promise;
      if (offline) throw new ApiConnectionError('network');
      return value;
    });
    await replace();
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(settled + 1));
    expect(usage()).toBeVisible();
    expect(panelTexts()).toEqual([...lines]);
    expect(action()).toBeDisabled();
    expect(action().props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(action());
    expect(transport).toHaveBeenCalledTimes(settled + 1);
    await act(async () => held.resolve({ status: 401, json: {} }));
    await waitFor(() =>
      expect(screen.getByTestId('anthropic-api-error')).toBeVisible(),
    );
    expect(action()).toBeEnabled();
    expect(panelTexts()).toEqual([...lines]);
    expect((await store.consentCredential())?.epoch).toBe(credential?.epoch);
    expect(credential?.isCurrent()).toBe(true);
    expect(transport).toHaveBeenCalledTimes(settled + 1);
    await exerciseTransitions(() => expect(panelTexts()).toEqual([...lines]));
  },
);

test('failed disconnect preserves the same persisted owner and display; later successful disconnect removes both', async () => {
  const { transport, store, before } = await openReportedAccount();
  const held = deferred<void>();
  mockKeychain.module.resetGenericPassword.mockImplementationOnce(async () => {
    await held.promise;
    throw new Error('synthetic storage failure');
  });
  await fireEvent.press(screen.getByTestId('anthropic-api-remove'));
  expect(usage()).toBeVisible();
  expect(panelTexts()).toEqual(reportedLines);
  expect(action()).toBeDisabled();
  await exerciseTransitions(() => expect(panelTexts()).toEqual(reportedLines));
  await act(async () => held.resolve());
  await waitFor(() =>
    expect(screen.getByTestId('anthropic-api-error')).toBeVisible(),
  );
  await waitFor(() => expect(action()).toBeEnabled());
  expect(panelTexts()).toEqual(reportedLines);
  const current = await store.consentCredential();
  expect(current?.epoch).toBe(before?.epoch);
  expect(before?.isCurrent()).toBe(false);
  expect(current?.isCurrent()).toBe(true);
  expect(transport).toHaveBeenCalledTimes(3);
  await fireEvent.press(screen.getByTestId('anthropic-api-remove'));
  await waitFor(() =>
    expect(screen.queryByTestId('provider-usage-section')).toBeNull(),
  );
  expect(await store.consentCredential()).toBeNull();
  expect(transport).toHaveBeenCalledTimes(3);
});

test('a held cost read is stopped before the pending key action and cannot overwrite the previous cost', async () => {
  const { transport } = await openReportedAccount();
  const release = holdNext(transport);
  await fireEvent.press(action());
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(4));
  const replacement = deferred<ApiHttpResponse>();
  transport.mockImplementationOnce(() => replacement.promise);
  await replace();
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(5));
  expect(panelTexts()).toEqual(reportedLines);
  expect(action()).toBeDisabled();
  expect(transport.mock.calls[3]?.[1]?.aborted).toBe(true);
  await release(identityReply);
  await act(async () => replacement.resolve({ status: 401, json: {} }));
  await waitFor(() => expect(action()).toBeEnabled());
  expect(panelTexts()).toEqual(reportedLines);
  expect(transport).toHaveBeenCalledTimes(5);
});
function scriptReplacement(transport: ReturnType<typeof makeTransport>) {
  for (const reply of workspaceConnectionReplies(true))
    transport.mockResolvedValueOnce(reply);
}

test('a successfully stored replacement gets a fresh unqueried cost panel for the same workspace', async () => {
  const { transport, store, before } = await openReportedAccount();
  scriptReplacement(transport);
  await replace();
  await waitFor(() => expect(panelTexts()).toEqual([...heading, notChecked]));
  expect(action()).toBeEnabled();
  const current = await store.consentCredential();
  expect(current?.epoch).not.toBe(before?.epoch);
  expect(current?.anthropicWorkspace).toEqual(before?.anthropicWorkspace);
  expect(before?.isCurrent()).toBe(false);
  expect(transport).toHaveBeenCalledTimes(6);
  expect(transport.mock.calls.slice(3).map(([request]) => request.url)).toEqual(
    [
      expect.stringContaining('/models?'),
      expect.stringContaining('/workspaces?'),
      expect.stringContaining('/models?'),
    ],
  );
});

test('a verified replacement that fails to write retains the display but requires a fresh credential witness', async () => {
  const { transport, store, before } = await openReportedAccount();
  scriptReplacement(transport);
  const write = deferred<void>();
  mockKeychain.module.setGenericPassword.mockImplementationOnce(async () => {
    await write.promise;
    throw new Error('synthetic storage failure');
  });
  await replace();
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(6));
  expect(panelTexts()).toEqual(reportedLines);
  expect(action()).toBeDisabled();
  await act(async () => write.resolve());
  await waitFor(() =>
    expect(screen.getByTestId('anthropic-api-error')).toBeVisible(),
  );
  expect(panelTexts()).toEqual(reportedLines);
  expect(action()).toBeEnabled();
  expect(before?.isCurrent()).toBe(false);
  expect((await store.consentCredential())?.epoch).toBe(before?.epoch);
  expect(transport).toHaveBeenCalledTimes(6);
  await fireEvent.press(action());
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(9));
  expect(panelTexts()).toEqual(reportedLines);
});

test('a false remove acknowledgement with a still-present key does not erase the cost', async () => {
  const { transport, store, before } = await openReportedAccount();
  mockKeychain.module.resetGenericPassword.mockResolvedValueOnce(false);
  await fireEvent.press(screen.getByTestId('anthropic-api-remove'));
  await waitFor(() =>
    expect(screen.getByTestId('anthropic-api-error')).toBeVisible(),
  );
  expect(panelTexts()).toEqual(reportedLines);
  expect(action()).toBeEnabled();
  expect((await store.consentCredential())?.epoch).toBe(before?.epoch);
  expect(before?.isCurrent()).toBe(false);
  expect(transport).toHaveBeenCalledTimes(3);
});

test('an unreadable credential after a failed mutation never retains the previous displayed owner', async () => {
  const { transport } = await openReportedAccount();
  const read = mockKeychain.module.getGenericPassword.getMockImplementation()!;
  mockKeychain.module.resetGenericPassword.mockRejectedValueOnce(
    new Error('synthetic failure'),
  );
  mockKeychain.module.getGenericPassword.mockRejectedValue(
    new Error('synthetic unavailable owner'),
  );
  try {
    await fireEvent.press(screen.getByTestId('anthropic-api-remove'));
    await waitFor(() =>
      expect(screen.queryByTestId('provider-usage-section')).toBeNull(),
    );
    expect(screen.queryByTestId('provider-reported-usage')).toBeNull();
    expect(transport).toHaveBeenCalledTimes(3);
  } finally {
    mockKeychain.module.getGenericPassword.mockImplementation(read);
  }
});

test('a concurrent external owner replacement retires the old cost even during a held local attempt', async () => {
  const { transport, store } = await openReportedAccount();
  const held = deferred<ApiHttpResponse>();
  transport.mockImplementationOnce(() => held.promise);
  await replace();
  await waitFor(() => expect(action()).toBeDisabled());
  await act(async () => store.saveKey('synthetic-other-workspace'));
  await waitFor(() =>
    expect(screen.queryByTestId('provider-reported-usage')).toBeNull(),
  );
  await act(async () => held.resolve({ status: 401, json: {} }));
  expect(screen.queryByTestId('provider-reported-usage')).toBeNull();
  expect(usage()).toBeVisible();
  expect(transport).toHaveBeenCalledTimes(4);
});
