import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../../storage/unifiedConsentChoices';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import {
  literatureConsent,
  tallestConsent,
} from '../testSupport/tallestConsent';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../overseasTransferSelection', () =>
  jest.requireActual('../overseasTransferSelection'),
);

const id = (part: string) => `inference-disclosure-${part}`;
const row = id('overseas-transfer');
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

const get = (part: string) => screen.getByTestId(id(part));
const press = (part: string) => fireEvent.press(get(part));
const allow = () => get('allow');
const checked = () =>
  ['all', 'transfer', 'overseas-transfer'].map(
    part => get(`${part}-checkbox`).props.accessibilityState?.checked,
  );
const hint = '필수 항목을 모두 선택해야 동의할 수 있어요.';
function expectWaiting(waiting: boolean) {
  expect(allow().props.accessibilityHint).toBe(waiting ? hint : undefined);
  expect(allow().props.accessibilityState?.disabled).toBe(waiting);
}
const stored = async () =>
  (await unifiedConsentChoicesStore.read()).overseasTransfer;
async function open(summary = tallestConsent(false)) {
  const onDecision = jest.fn();
  const view = await render(
    <InferenceDisclosureSheet summary={summary} onDecision={onDecision} />,
  );
  return { onDecision, view };
}
const settled = () => screen.findByTestId(`${row}-checkbox`);

test('every item starts unticked, and approval waits for all of them', async () => {
  const { onDecision, view } = await open();
  await settled();
  expect(checked()).toEqual([false, false, false]);
  expectWaiting(true);
  await fireEvent.press(allow());
  expect(onDecision).not.toHaveBeenCalled();

  // One item is not enough; the last one also ticks 전체 동의.
  await press('transfer-checkbox');
  expect(checked()).toEqual(['mixed', true, false]);
  expectWaiting(true);
  await press('overseas-transfer-checkbox');
  expect(checked()).toEqual([true, true, true]);
  expectWaiting(false);
  await press('all-checkbox');
  expect(checked()).toEqual([false, false, false]);
  // A mixed 전체 동의 ticks the rest.
  await press('transfer-checkbox');
  await press('all-checkbox');
  expect(checked()).toEqual([true, true, true]);

  // Reading either full text changes no tick.
  await press('overseas-transfer-detail');
  await fireEvent.press(
    screen.getByTestId('privacy-notice-modal-close-overseas'),
  );
  await press('transfer-detail');
  await fireEvent.press(
    screen.getByTestId('privacy-notice-modal-close-inference-disclosure'),
  );
  expect(checked()).toEqual([true, true, true]);
  expect(choose).not.toHaveBeenCalled();

  // The overseas choice is stored before the consent of the feature.
  onDecision.mockImplementation(() =>
    expect(choose.mock.results[0]?.type).toBe('return'),
  );
  await fireEvent.press(allow());
  await waitFor(() => expect(onDecision).toHaveBeenCalledWith(true));
  expect(onDecision).toHaveBeenCalledTimes(1);
  expect(await stored()).toBe(true);
  await view.unmount();

  // The next consent for a model outside the device asks for both again, unticked.
  const next = await open();
  await act(async () => {});
  expect(checked()).toEqual([false, false, false]);
  for (const only of ['transfer-checkbox', 'overseas-transfer-checkbox']) {
    await press(only);
    expectWaiting(true);
    await fireEvent.press(allow());
    expect(next.onDecision).not.toHaveBeenCalled();
    await press(only);
  }
  await press('all-checkbox');
  await fireEvent.press(allow());
  expect(next.onDecision).toHaveBeenCalledWith(true);
  expect(choose).toHaveBeenCalledTimes(1);
});

test('a search beside an on-device model asks for the overseas item only while it is not stored', async () => {
  const first = await open(literatureConsent());
  await settled();
  expect(checked()).toEqual([false, false, false]);
  await first.view.unmount();
  await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  await open(literatureConsent());
  await act(async () => {});
  expect(screen.queryByTestId(`${row}-checkbox`)).toBeNull();
  await press('transfer-checkbox');
  expectWaiting(false);
});

test('the previous notice version asks for both items again', async () => {
  await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  await connection.database.execute(
    "UPDATE unified_consent_choices SET notice_version = '2026-12-29-draft-3'",
  );
  const { onDecision } = await open();
  await settled();
  expect(checked()).toEqual([false, false, false]);
  expect(await stored()).toBe(false);
  expectWaiting(true);
  await fireEvent.press(allow());
  expect(onDecision).not.toHaveBeenCalled();
  await press('transfer-checkbox');
  expectWaiting(true);
  await fireEvent.press(allow());
  expect(onDecision).not.toHaveBeenCalled();
  await press('overseas-transfer-checkbox');
  expectWaiting(false);
  await fireEvent.press(allow());
  expect(onDecision).toHaveBeenCalledWith(true);
  expect(await stored()).toBe(true);
});

test('unticking, cancelling and closing withdraw nothing that is stored', async () => {
  await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  choose.mockClear();
  const { onDecision } = await open();
  await act(async () => {});
  await press('all-checkbox');
  await press('all-checkbox');
  await press('transfer-checkbox');
  await press('transfer-checkbox');
  await press('cancel');
  await fireEvent(get('modal'), 'requestClose');
  expect(onDecision.mock.calls).toEqual([[false], [false]]);
  expect(choose).not.toHaveBeenCalled();
  expect(await stored()).toBe(true);
});

test('closing a sheet with every item ticked stores nothing', async () => {
  const { onDecision } = await open();
  await settled();
  await press('all-checkbox');
  await press('cancel');
  expect(onDecision).toHaveBeenCalledWith(false);
  expect(choose).not.toHaveBeenCalled();
  expect(await stored()).toBe(false);
});

test('a choice that could not be saved approves nothing and says so', async () => {
  const { onDecision } = await open();
  await settled();
  choose.mockRejectedValueOnce(new Error('Synthetic lock'));
  await press('all-checkbox');
  await fireEvent.press(allow());
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '선택을 저장하지 못했어요. 다시 눌러 주세요.',
  );
  expect(checked()).toEqual(['mixed', true, false]);
  expectWaiting(true);
  expect(onDecision).not.toHaveBeenCalled();
  await press('overseas-transfer-checkbox');
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.press(allow());
  await waitFor(() => expect(onDecision).toHaveBeenCalledWith(true));
});

test('a second consent in the same sheet starts without a tick', async () => {
  const { view } = await open();
  await settled();
  await press('all-checkbox');
  await view.rerender(
    <InferenceDisclosureSheet
      summary={tallestConsent(true)}
      onDecision={jest.fn()}
    />,
  );
  expect(checked()).toEqual([false, false, false]);
});

test('leaving the app, returning and a lock keep the tick and the open full text', async () => {
  const listeners = new Set<(next: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, next) => {
    listeners.add(next as (phase: AppStateStatus) => void);
    return { remove: jest.fn() };
  });
  await open();
  await settled();
  await press('all-checkbox');
  await press('overseas-transfer-detail');
  for (const phase of ['inactive', 'background', 'active'] as const) {
    await act(async () => listeners.forEach(notify => notify(phase)));
    expect(checked()).toEqual([true, true, true]);
    expect(allow()).toBeEnabled();
    expect(
      screen.getByTestId('privacy-notice-modal-document-overseas'),
    ).toBeTruthy();
  }
});
