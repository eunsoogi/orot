import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { installDisplayTransitions } from '../../../../test-support/displayTransitions';
import {
  organizationId,
  workspaceId,
  now,
  makeTransport,
  notChecked,
  checking,
  refused,
  failed,
  earlier,
  at,
  noData,
  refusedReply,
  emptyReply,
  panelTexts,
  heading,
  reportedLines,
  action,
  openPanel,
  holdNext,
  identityReply,
} from '../testSupport/reportedCostPanelFixture';

const exerciseTransitions = installDisplayTransitions();
beforeEach(() => {
  mockKeychain.items.clear();
  jest.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(() => jest.restoreAllMocks());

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
  'after a success, the %s keeps the earlier cost, period and time beside the new state',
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
    // The new state and the note about the earlier cost are separate lines in this order.
    const settled = [...reportedLines, state, earlier];
    await waitFor(() => expect(panelTexts()).toEqual(settled));
    expect(action()).toHaveAccessibleName('실제 비용 다시 확인');

    await exerciseTransitions(() => expect(panelTexts()).toEqual(settled));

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

test.each([
  ['refused', refusedReply, refused],
  ['failed', { status: 500, json: {} }, failed],
] as const)(
  'a key replaced after a %s check returns to not checked',
  async (_name, reply, state) => {
    const transport = makeTransport(reply);
    const store = await openPanel(transport);
    await fireEvent.press(action());
    await waitFor(() => expect(panelTexts()).toContain(state));
    await act(async () => {
      await store.saveKey('synthetic-next', { organizationId, workspaceId });
    });
    await waitFor(() => expect(panelTexts()).toEqual([...heading, notChecked]));
    expect(action()).toHaveAccessibleName('실제 비용 확인');
  },
);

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

test('an external failed write restores the historical display only after reading the same persisted owner', async () => {
  const transport = makeTransport();
  const store = await openPanel(transport);
  const before = await store.consentCredential();
  await fireEvent.press(action());
  await waitFor(() => expect(panelTexts()).toEqual(reportedLines));
  mockKeychain.module.setGenericPassword.mockRejectedValueOnce(
    new Error('synthetic storage failure'),
  );
  await act(async () => {
    await expect(store.saveKey('synthetic-next')).rejects.toThrow();
  });
  await waitFor(() => expect(panelTexts()).toEqual(reportedLines));
  expect(before?.isCurrent()).toBe(false);
  expect((await store.consentCredential())?.epoch).toBe(before?.epoch);
  expect(transport).toHaveBeenCalledTimes(3);
});
