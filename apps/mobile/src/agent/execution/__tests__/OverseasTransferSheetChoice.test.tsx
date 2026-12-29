import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../../storage/unifiedConsentChoices';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { tallestConsent } from '../testSupport/tallestConsent';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../overseasTransferSelection', () =>
  jest.requireActual('../overseasTransferSelection'),
);

const row = 'inference-disclosure-overseas-transfer';
let connection: ReturnType<typeof openSqliteTestDatabase>;
let choose: jest.SpyInstance;
beforeEach(() => {
  connection = openSqliteTestDatabase(':memory:');
  const store = createUnifiedConsentChoicesStore(connection.database);
  jest.spyOn(unifiedConsentChoicesStore, 'read').mockImplementation(store.read);
  choose = jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockImplementation(store.choose);
});
afterEach(() => {
  jest.restoreAllMocks();
  connection.close();
});

const box = () => screen.getByTestId(`${row}-checkbox`);
const checked = () => box().props.accessibilityState?.checked;
const allow = () => screen.getByTestId('inference-disclosure-allow');
const needed = '국외 이전 동의를 선택해야 승인할 수 있어요.';
/** The line at the approve button and the hint of that button say the same. */
function expectWaiting(waiting: boolean) {
  const footer = within(screen.getByTestId('inference-disclosure-decision'));
  expect(footer.queryAllByText(needed)).toHaveLength(waiting ? 1 : 0);
  expect(allow().props.accessibilityHint).toBe(waiting ? needed : undefined);
  expect(allow().props.accessibilityState?.disabled).toBe(waiting);
}
const stored = async () =>
  (await unifiedConsentChoicesStore.read()).overseasTransfer;
async function open() {
  const onDecision = jest.fn();
  const view = await render(
    <InferenceDisclosureSheet
      summary={tallestConsent(false)}
      onDecision={onDecision}
    />,
  );
  return { onDecision, view };
}

test('the sheet offers the unselected row, and approval waits for it', async () => {
  const { onDecision, view } = await open();
  await waitFor(() => expect(checked()).toBe(false));
  expect(box().props.accessibilityRole).toBe('checkbox');
  expect(
    within(box()).getByText('(필수) 개인정보 국외 이전 동의'),
  ).toBeTruthy();
  expect(screen.queryByText(/\(선택\)/)).toBeNull();
  expectWaiting(true);
  expect(screen.queryAllByRole('switch')).toHaveLength(0);
  const detail = screen.getByTestId(`${row}-detail`);
  for (const target of [box(), detail])
    expect(
      StyleSheet.flatten(target.props.style)?.minHeight,
    ).toBeGreaterThanOrEqual(44);
  expect(allow()).toBeDisabled();
  await fireEvent.press(allow());
  expect(onDecision).not.toHaveBeenCalled();

  // Reading the full text selects nothing.
  await fireEvent.press(detail);
  expect(
    screen.getByTestId('privacy-notice-modal-document-overseas'),
  ).toBeTruthy();
  await fireEvent.press(
    screen.getByTestId('privacy-notice-modal-close-overseas'),
  );
  expect(checked()).toBe(false);

  await fireEvent.press(box());
  expect(checked()).toBe(true);
  expectWaiting(false);
  await fireEvent.press(box());
  expectWaiting(true);
  await fireEvent.press(box());
  expect(await stored()).toBe(false);
  await fireEvent.press(allow());
  await waitFor(() => expect(onDecision).toHaveBeenCalledWith(true));
  expect(onDecision).toHaveBeenCalledTimes(1);
  expect(await stored()).toBe(true);
  await view.unmount();

  // The next consent, of any feature, does not ask for the row again.
  const next = await open();
  await waitFor(() => expect(allow()).toBeEnabled());
  expect(screen.queryByTestId(row)).toBeNull();
  expectWaiting(false);
  await fireEvent.press(allow());
  expect(next.onDecision).toHaveBeenCalledWith(true);
  expect(choose).toHaveBeenCalledTimes(1);
});

test('closing the sheet stores nothing, whether the row was ticked or not', async () => {
  const { onDecision } = await open();
  await waitFor(() => expect(checked()).toBe(false));
  await fireEvent.press(box());
  await fireEvent.press(screen.getByTestId('inference-disclosure-cancel'));
  expect(onDecision).toHaveBeenCalledWith(false);
  expect(choose).not.toHaveBeenCalled();
  expect(await stored()).toBe(false);
});

test('a row that could not be saved approves nothing and says so', async () => {
  const { onDecision } = await open();
  await waitFor(() => expect(checked()).toBe(false));
  choose.mockRejectedValueOnce(new Error('Synthetic lock'));
  await fireEvent.press(box());
  await fireEvent.press(allow());
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '선택을 저장하지 못했어요. 다시 눌러 주세요.',
  );
  expect(checked()).toBe(false);
  expect(onDecision).not.toHaveBeenCalled();
  await fireEvent.press(box());
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.press(allow());
  await waitFor(() => expect(onDecision).toHaveBeenCalledWith(true));
});

test('leaving the app, returning and a lock keep the tick and the open full text', async () => {
  const listeners = new Set<(next: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, next) => {
    listeners.add(next as (phase: AppStateStatus) => void);
    return { remove: jest.fn() };
  });
  await open();
  await waitFor(() => expect(checked()).toBe(false));
  await fireEvent.press(box());
  await fireEvent.press(screen.getByTestId(`${row}-detail`));
  for (const phase of ['inactive', 'background', 'active'] as const) {
    await act(async () => listeners.forEach(notify => notify(phase)));
    expect(checked()).toBe(true);
    expect(allow()).toBeEnabled();
    expect(
      screen.getByTestId('privacy-notice-modal-document-overseas'),
    ).toBeTruthy();
  }
});
