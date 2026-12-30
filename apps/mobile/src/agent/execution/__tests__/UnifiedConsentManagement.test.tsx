import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  Alert,
  AppState,
  StyleSheet,
  type AlertButton,
  type AppStateStatus,
} from 'react-native';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { resetInferenceConsentReceipts } from '../../../storage/inferenceConsentStorage';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../../storage/unifiedConsentChoices';
import { beginConsentReset, finishConsentReset } from '../consentRevision';
import { UnifiedConsentManagementSection } from '../UnifiedConsentManagementSection';

jest.mock('../../../storage/inferenceConsentStorage', () => ({
  resetInferenceConsentReceipts: jest.fn(),
}));

const row = 'unified-consent-overseas-transfer';
const reset = jest.mocked(resetInferenceConsentReceipts);
const openNotice = jest.fn();
let connection: ReturnType<typeof openSqliteTestDatabase>;

beforeEach(() => {
  connection = openSqliteTestDatabase(':memory:');
  const store = createUnifiedConsentChoicesStore(connection.database);
  jest.spyOn(unifiedConsentChoicesStore, 'read').mockImplementation(store.read);
  jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockImplementation(store.choose);
  reset.mockImplementation(() => store.choose({ overseasTransfer: false }));
});
afterEach(() => {
  finishConsentReset();
  jest.restoreAllMocks();
  reset.mockReset();
  openNotice.mockReset();
  connection.close();
});

const box = () => screen.getByTestId(`${row}-checkbox`);
const state = () => box().props.accessibilityState;
const stored = () => unifiedConsentChoicesStore.read();
async function open(selected = true, onClearingChange?: jest.Mock) {
  if (selected)
    await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  jest.mocked(unifiedConsentChoicesStore.choose).mockClear();
  const view = await render(
    <UnifiedConsentManagementSection
      onClearingChange={onClearingChange}
      onOpenOverseasNotice={openNotice}
    />,
  );
  await waitFor(() =>
    expect(state()).toEqual({ checked: selected, disabled: !selected }),
  );
  return view;
}
/** The press starts the reset; the test decides when it settles. */
const answer = ({ onPress }: AlertButton) =>
  act(async () => {
    onPress?.();
  });
/** Unticks the row; the test presses a button of the confirmation. */
async function untick() {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(box());
  const call = alert.mock.calls.at(-1)!;
  alert.mockRestore();
  return {
    texts: [call[0], call[1], ...call[2]!.map(({ text }) => text)],
    cancel: () => answer(call[2]![0]!),
    confirm: () => answer(call[2]![1]!),
  };
}

test('the consent cannot be given here, and reading changes no tick', async () => {
  const view = await open(false);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(box());
  expect(state()).toEqual({ checked: false, disabled: true });
  expect(alert).not.toHaveBeenCalled();
  expect(unifiedConsentChoicesStore.choose).not.toHaveBeenCalled();
  expect(await stored()).toEqual({ overseasTransfer: false });
  await view.unmount();

  await open();
  await fireEvent.press(screen.getByTestId(`${row}-detail`));
  expect(openNotice).toHaveBeenCalledTimes(1);
  expect(state()?.checked).toBe(true);
  expect(unifiedConsentChoicesStore.choose).not.toHaveBeenCalled();
});

test('one row says what it is, how it is given and how it is withdrawn', async () => {
  await open();
  expect(
    screen
      .getAllByRole('checkbox')
      .map(({ props }) => [props.accessibilityLabel, props.testID]),
  ).toEqual([['필수, 개인정보 국외 이전 동의', `${row}-checkbox`]]);
  expect(
    screen.getAllByRole('button').map(({ props }) => props.accessibilityLabel),
  ).toEqual(['개인정보 국외 이전 동의 전체 보기']);
  for (const target of [box(), screen.getByTestId(`${row}-detail`)])
    expect(
      StyleSheet.flatten(target.props.style)?.minHeight,
    ).toBeGreaterThanOrEqual(44);
  expect(screen.getByTestId('unified-consent-caption')).toHaveTextContent(
    '동의는 모델 설정에서 모델을 저장할 때 해요. 선택을 풀면 국외 이전 동의와 저장된 외부 전송 동의가 모두 철회돼요.',
    { exact: true },
  );
  expect(screen.queryAllByRole('header')).toHaveLength(0);
  expect(
    screen.queryByText(/통합 동의|외부 전송 동의$|처리방침 확인|전문 보기/),
  ).toBeNull();
});

test('unticking asks first, then withdraws and shows its progress and result', async () => {
  const onClearingChange = jest.fn();
  let finish!: () => void;
  reset.mockImplementation(async () => {
    await new Promise<void>(resolve => {
      finish = resolve;
    });
    await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  });
  await open(true, onClearingChange);
  const first = await untick();
  expect(first.texts).toEqual([
    '외부 전송 동의를 철회할까요?',
    '국외 이전 동의와 저장된 외부 전송 동의를 모두 철회하고, 진행 중인 자동 승인을 무효화해요. 진료 기록이나 다른 앱 자료는 삭제되지 않아요. 다음 외부 전송 전에 모델 설정에서 다시 동의해 주세요.',
    '취소',
    '동의 철회',
  ]);
  await first.cancel();
  expect(state()).toEqual({ checked: true, disabled: false });
  expect(reset).not.toHaveBeenCalled();
  expect(await stored()).toEqual({ overseasTransfer: true });

  await (await untick()).confirm();
  expect(reset).toHaveBeenCalledTimes(1);
  expect(onClearingChange).toHaveBeenLastCalledWith(true);
  expect(state()).toEqual({ checked: true, disabled: true });
  expect(screen.getByRole('progressbar')).toHaveTextContent(
    '동의를 철회하고 있어요.',
  );

  await act(async () => finish());
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '동의를 철회했어요. 다음 외부 전송 전에 모델 설정에서 다시 동의해 주세요.',
  );
  expect(onClearingChange).toHaveBeenLastCalledWith(false);
  expect(state()).toEqual({ checked: false, disabled: true });
});

test('the row stays ticked until the whole withdrawal is stored, so it can be tried again', async () => {
  const store = unifiedConsentChoicesStore;
  reset.mockImplementationOnce(async () => {
    beginConsentReset();
    await store.choose({ overseasTransfer: false });
    throw new Error('Synthetic write failure');
  });
  const view = await open();
  await (await untick()).confirm();
  const failed =
    '동의를 철회하지 못했어요. 자동 재사용은 중단했어요. 다시 시도해 주세요.';
  expect(screen.getByRole('alert')).toHaveTextContent(failed);
  expect(await stored()).toEqual({ overseasTransfer: false });
  expect(state()).toEqual({ checked: true, disabled: false });
  await view.unmount();

  // Coming back to the page keeps the way to finish it.
  await render(
    <UnifiedConsentManagementSection onOpenOverseasNotice={openNotice} />,
  );
  await waitFor(() =>
    expect(state()).toEqual({ checked: true, disabled: false }),
  );
  reset.mockImplementationOnce(async () => finishConsentReset());
  await (await untick()).confirm();
  expect(reset).toHaveBeenCalledTimes(2);
  expect(state()).toEqual({ checked: false, disabled: true });
});

test('a choice saved or lost elsewhere reaches the row without blanking it', async () => {
  let listener: ((next: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, next) => {
    listener = next as (phase: AppStateStatus) => void;
    return { remove: jest.fn() };
  });
  await open(false);
  let deliver!: () => void;
  jest.mocked(unifiedConsentChoicesStore.read).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        deliver = () => resolve({ overseasTransfer: true });
      }),
  );
  await act(() =>
    unifiedConsentChoicesStore.choose({ overseasTransfer: true }),
  );
  // What is shown stays until the new state was read.
  expect(state()).toEqual({ checked: false, disabled: true });
  await act(async () => deliver());
  for (const phase of ['inactive', 'background', 'active'] as const) {
    await act(async () => listener?.(phase));
    expect(state()).toEqual({ checked: true, disabled: false });
  }

  // A state that cannot be read again is not offered as if it were known.
  jest
    .mocked(unifiedConsentChoicesStore.read)
    .mockRejectedValueOnce(new Error('Synthetic read failure'));
  await act(() =>
    unifiedConsentChoicesStore.choose({ overseasTransfer: false }),
  );
  expect(screen.getByTestId('unified-consent-choice-error')).toHaveTextContent(
    '선택한 내용을 읽지 못했어요. 화면을 다시 열어 주세요.',
  );
  expect(state()?.disabled).toBe(true);
});
