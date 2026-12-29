import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { resetInferenceConsentReceipts } from '../../../storage/inferenceConsentStorage';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../../storage/unifiedConsentChoices';
import { UnifiedConsentManagementSection } from '../UnifiedConsentManagementSection';

jest.mock('../../../storage/inferenceConsentStorage', () => ({
  resetInferenceConsentReceipts: jest.fn(),
}));

const policy = 'unified-consent-privacy-policy';
const overseas = 'unified-consent-overseas-transfer';
const reset = jest.mocked(resetInferenceConsentReceipts);
let connection: ReturnType<typeof openSqliteTestDatabase>;

beforeEach(() => {
  connection = openSqliteTestDatabase(':memory:');
  const store = createUnifiedConsentChoicesStore(connection.database);
  jest.spyOn(unifiedConsentChoicesStore, 'read').mockImplementation(store.read);
  jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockImplementation(store.choose);
});
afterEach(() => {
  jest.restoreAllMocks();
  reset.mockReset();
  connection.close();
});

const box = (row: string) => screen.getByTestId(`${row}-checkbox`);
const state = (row: string) => box(row).props.accessibilityState;
async function open(
  props: Parameters<typeof UnifiedConsentManagementSection>[0] = {},
) {
  const view = await render(<UnifiedConsentManagementSection {...props} />);
  await waitFor(() => expect(state(policy)?.disabled).toBe(false));
  return view;
}
const stored = () => unifiedConsentChoicesStore.read();

test('both rows start unselected, and opening or closing a full text selects nothing', async () => {
  await open();
  // Only a consent sheet marks the overseas row as required.
  expect(
    within(box(overseas)).getByText('개인정보 국외 이전 동의'),
  ).toBeTruthy();
  expect(screen.queryByText(/\((선택|필수)\)|승인할 수 있어요/)).toBeNull();
  expect(
    screen.getByText(
      '개인정보 처리방침 확인과 국외 이전 동의는 아래에서 각각 선택하고 철회할 수 있어요. 전문을 열거나 닫아도 선택 상태는 바뀌지 않아요.',
    ),
  ).toBeTruthy();
  for (const [row, document] of [
    [policy, 'privacy'],
    [overseas, 'overseas'],
  ] as const) {
    expect(box(row).props.accessibilityRole).toBe('checkbox');
    expect(state(row)?.checked).toBe(false);
    const detail = screen.getByTestId(`${row}-detail`);
    expect(detail.props.accessibilityRole).toBe('button');
    for (const target of [box(row), detail])
      expect(
        StyleSheet.flatten(target.props.style)?.minHeight,
      ).toBeGreaterThanOrEqual(44);
    await fireEvent.press(detail);
    expect(
      screen.getByTestId(`privacy-notice-modal-document-${document}`),
    ).toBeTruthy();
    expect(state(row)?.checked).toBe(false);
    await fireEvent.press(
      screen.getByTestId(`privacy-notice-modal-close-${document}`),
    );
    expect(state(row)?.checked).toBe(false);
  }
  expect(await stored()).toEqual({
    privacyPolicy: false,
    overseasTransfer: false,
  });
});

test('confirming the policy leaves the overseas row alone and is still there on return', async () => {
  let listener: ((next: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, next) => {
    listener = next as (phase: AppStateStatus) => void;
    return { remove: jest.fn() };
  });
  const view = await open();
  await fireEvent.press(box(policy));
  const expectPolicyOnly = () => {
    expect(state(policy)?.checked).toBe(true);
    expect(state(overseas)?.checked).toBe(false);
  };
  expectPolicyOnly();
  for (const phase of ['inactive', 'background', 'active'] as const) {
    await act(async () => listener?.(phase));
    expectPolicyOnly();
  }
  expect(await stored()).toEqual({
    privacyPolicy: true,
    overseasTransfer: false,
  });
  await view.unmount();
  await open();
  expectPolicyOnly();
  await fireEvent.press(box(policy));
  expect(await stored()).toMatchObject({ privacyPolicy: false });
  expect(reset).not.toHaveBeenCalled();
});

test('unselecting overseas transfer asks first, then withdraws every stored transfer consent', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const onClearingChange = jest.fn();
  let finish!: () => void;
  reset.mockReturnValue(
    new Promise<void>(resolve => {
      finish = resolve;
    }),
  );
  await open({ onClearingChange });
  await fireEvent.press(box(policy));
  await fireEvent.press(box(overseas));
  expect(await stored()).toMatchObject({ overseasTransfer: true });

  // Cancelling keeps the choice and the stored consent together.
  await fireEvent.press(box(overseas));
  alert.mock.calls[0]?.[2]?.[0]?.onPress?.();
  expect(state(overseas)?.checked).toBe(true);
  expect(reset).not.toHaveBeenCalled();

  await fireEvent.press(box(overseas));
  await act(async () => {
    // The press starts the reset; the test decides when it settles.
    alert.mock.calls[1]?.[2]?.[1]?.onPress?.();
  });
  expect(reset).toHaveBeenCalledTimes(1);
  expect(onClearingChange).toHaveBeenLastCalledWith(true);
  expect(state(overseas)).toMatchObject({ checked: true, disabled: true });

  await act(async () => finish());
  expect(screen.getByTestId('inference-consent-cleared')).toBeTruthy();
  expect(onClearingChange).toHaveBeenLastCalledWith(false);
  expect(state(overseas)?.checked).toBe(false);
  expect(state(policy)?.checked).toBe(true);
});

test('a failed withdrawal keeps the overseas row selected', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  reset.mockRejectedValue(new Error('Synthetic write failure'));
  await open();
  await fireEvent.press(box(overseas));
  await fireEvent.press(box(overseas));
  await act(async () => {
    // The press starts the reset; the test decides when it settles.
    alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
  });
  expect(screen.getByTestId('inference-consent-failed')).toBeTruthy();
  expect(state(overseas)?.checked).toBe(true);
});

test('a choice that cannot be saved or read is never shown as selected', async () => {
  const view = await open();
  jest
    .mocked(unifiedConsentChoicesStore.choose)
    .mockRejectedValueOnce(new Error('Synthetic write failure'));
  await fireEvent.press(box(overseas));
  expect(
    await screen.findByTestId('unified-consent-choice-error'),
  ).toBeTruthy();
  expect(state(overseas)?.checked).toBe(false);
  await view.unmount();

  jest
    .mocked(unifiedConsentChoicesStore.read)
    .mockRejectedValueOnce(new Error('Synthetic read failure'));
  await render(<UnifiedConsentManagementSection />);
  expect(
    await screen.findByTestId('unified-consent-choice-error'),
  ).toBeTruthy();
  expect(state(overseas)).toMatchObject({ checked: false, disabled: true });
  expect(screen.getByTestId('inference-consent-clear')).toBeTruthy();
});

test('a choice saved elsewhere on the page reaches the row without blanking it', async () => {
  await open();
  await fireEvent.press(box(policy));
  const saved = await stored();
  let deliver!: () => void;
  jest.mocked(unifiedConsentChoicesStore.read).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        deliver = () => resolve({ ...saved, overseasTransfer: true });
      }),
  );
  await act(() =>
    unifiedConsentChoicesStore.choose({ overseasTransfer: true }),
  );
  // What is shown stays until the new state was read.
  expect(state(policy)).toMatchObject({ checked: true, disabled: false });
  expect(state(overseas)).toMatchObject({ checked: false, disabled: false });
  await act(async () => deliver());
  expect(state(policy)?.checked).toBe(true);
  expect(state(overseas)).toMatchObject({ checked: true, disabled: false });

  // A state that cannot be read again is not shown as if it were known.
  jest
    .mocked(unifiedConsentChoicesStore.read)
    .mockRejectedValueOnce(new Error('Synthetic read failure'));
  await act(() =>
    unifiedConsentChoicesStore.choose({ overseasTransfer: false }),
  );
  expect(screen.getByTestId('unified-consent-choice-error')).toBeTruthy();
  expect(state(overseas)?.disabled).toBe(true);
});
