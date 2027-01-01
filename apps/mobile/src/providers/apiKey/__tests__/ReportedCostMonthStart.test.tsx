import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { mockDailyDeviceZone } from '../../../aiFeatures/integration/testSupport/observeDailyDispatchSql';
import { appColors } from '../../../layout/appColors';
import { installDisplayTransitions } from '../../../../test-support/displayTransitions';
import {
  action,
  emptyReply,
  failed,
  heading,
  identityReply,
  makeTransport,
  notChecked,
  now,
  organizationId,
  workspaceId,
  openPanel,
  panelTexts,
  refused,
} from '../testSupport/reportedCostPanelFixture';

const first = Date.parse('2027-01-01T00:00:00Z');
const hour = 60 * 60_000;
const text = (time: string) =>
  `이번 달 비용은 아직 집계되지 않았어요. ${time} 이후에 다시 확인해 주세요.`;
const state = () => screen.getByTestId('provider-reported-usage-state');
const transitions = installDisplayTransitions();

beforeEach(() => {
  mockKeychain.items.clear();
});
afterEach(() => jest.restoreAllMocks());

test.each([
  ['Asia/Seoul', '2027년 1월 1일 10:00', first],
  ['Asia/Seoul', '2027년 1월 1일 10:00', first + hour - 1000],
  ['America/New_York', '2026년 12월 31일 20:00', first],
  ['America/New_York', '2026년 12월 31일 20:00', first + hour - 1000],
] as const)(
  'month-start response uses the actual %s display zone (%s) at UTC %s',
  async (zone, time, instant) => {
    mockDailyDeviceZone(() => zone);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(instant);
    const speak = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {})
      .mockClear();
    const transport = makeTransport();
    await openPanel(transport);
    expect(panelTexts()).toEqual([...heading, notChecked]);
    await fireEvent.press(action());
    await waitFor(() => expect(panelTexts()).toEqual([...heading, text(time)]));
    expect(action()).toHaveAccessibleName('실제 비용 확인');
    expect(action()).not.toBeBusy();
    expect(action()).toBeEnabled();
    expect(transport).not.toHaveBeenCalled();
    expect(state().props.accessibilityRole).toBeUndefined();
    expect(StyleSheet.flatten(state().props.style).color).toBe(
      appColors.secondary,
    );
    expect(state().props.numberOfLines).toBeUndefined();
    expect(state().props.allowFontScaling).not.toBe(false);
    expect(StyleSheet.flatten(state().props.style).height).toBeUndefined();
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith(text(time));
    clock.mockReturnValue(first + hour - 1000);
    await fireEvent.press(action());
    expect(panelTexts()).toEqual([...heading, text(time)]);
    await transitions(() =>
      expect(panelTexts()).toEqual([...heading, text(time)]),
    );
    expect(speak).toHaveBeenCalledTimes(1);
    expect(transport).not.toHaveBeenCalled();
    expect(screen.queryByText('확인할 수 없어요', { exact: false })).toBeNull();

    clock.mockReturnValue(first + hour);
    transport.mockImplementation(async request =>
      request.url.includes('/models?')
        ? identityReply
        : request.url.includes('/spend_limits?')
          ? {
              status: 200,
              accountIdentity: identityReply.accountIdentity
                ? {
                    organizationId:
                      identityReply.accountIdentity.organizationId,
                  }
                : undefined,
              json: { data: [], next_page: null },
            }
          : emptyReply,
    );
    await fireEvent.press(action());
    await waitFor(() =>
      expect(action()).toHaveAccessibleName('실제 비용 다시 확인'),
    );
    expect(transport).toHaveBeenCalledTimes(4);
    for (const [request] of transport.mock.calls.filter(([call]) =>
      call.url.includes('/analytics/'),
    )) {
      const query = new URL(request.url).searchParams;
      expect(query.get('starting_at')).toBe('2027-01-01T00:00:00.000Z');
      expect(query.get('ending_at')).toBe('2027-01-01T01:00:00.000Z');
    }
    expect(panelTexts()).not.toContain(text(time));
    expect(speak).toHaveBeenCalledTimes(1);
  },
);

test('the visible month notice is not a new check and keeps the last verified cost and check time', async () => {
  mockDailyDeviceZone(() => 'Asia/Seoul');
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const transport = makeTransport();
  await openPanel(transport);
  await fireEvent.press(action());
  await waitFor(() =>
    expect(screen.getByTestId('provider-reported-usage-cost')).toBeVisible(),
  );
  const settled = panelTexts();
  clock.mockReturnValue(first + hour - 1000);
  await fireEvent.press(action());
  const message = text('2027년 1월 1일 10:00');
  await waitFor(() => expect(panelTexts()).toEqual([...settled, message]));
  expect(action()).toHaveAccessibleName('실제 비용 다시 확인');
  expect(state().props.accessibilityRole).toBeUndefined();
  expect(transport).toHaveBeenCalledTimes(4);
  await transitions(() => expect(panelTexts()).toEqual([...settled, message]));
});

test.each([
  [400, failed],
  [401, refused],
  [403, refused],
] as const)(
  'a cost response %s says what is known, not an inferred access refusal',
  async (status, message) => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const transport = makeTransport({ status, json: {} });
    await openPanel(transport);
    await fireEvent.press(action());
    await waitFor(() => expect(state()).toHaveTextContent(message));
    expect(state().props.accessibilityRole).toBe(
      status === 400 ? 'alert' : undefined,
    );
    expect(action()).toHaveAccessibleName('실제 비용 다시 확인');
    expect(transport).toHaveBeenCalledTimes(4);
  },
);

test('a month notice does not become a check result or follow a replaced credential', async () => {
  mockDailyDeviceZone(() => 'Asia/Seoul');
  jest.spyOn(Date, 'now').mockReturnValue(first);
  const transport = makeTransport();
  const store = await openPanel(transport);
  await fireEvent.press(action());
  await waitFor(() =>
    expect(panelTexts()).toEqual([...heading, text('2027년 1월 1일 10:00')]),
  );
  await act(async () => {
    await store.saveKey('synthetic-next', { organizationId, workspaceId });
  });
  await waitFor(() => expect(panelTexts()).toEqual([...heading, notChecked]));
  expect(action()).toHaveAccessibleName('실제 비용 확인');
  expect(transport).not.toHaveBeenCalled();
});
