import {
  box,
  open,
  openNotice,
  openTransferNotice,
  row,
  state,
  stored,
  transferRow,
  transfers,
} from '../testSupport/consentManagementFixture';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert, AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { unifiedConsentChoicesStore } from '../../../storage/unifiedConsentChoices';

test('the consent cannot be given here, and reading changes no tick', async () => {
  const view = await open(false);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(box());
  await fireEvent.press(box(transferRow));
  expect(state()).toEqual({ checked: false, disabled: true });
  expect(state(transferRow)).toEqual({ checked: false, disabled: true });
  expect(alert).not.toHaveBeenCalled();
  expect(unifiedConsentChoicesStore.choose).not.toHaveBeenCalled();
  expect(await stored()).toEqual({ overseasTransfer: false });
  await view.unmount();

  await open();
  await fireEvent.press(screen.getByTestId(`${row}-detail`));
  expect(openNotice).toHaveBeenCalledTimes(1);
  expect(openTransferNotice).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId(`${transferRow}-detail`));
  expect(openTransferNotice).toHaveBeenCalledTimes(1);
  expect(openNotice).toHaveBeenCalledTimes(1);
  expect(state(transferRow)?.checked).toBe(true);
  expect(state()?.checked).toBe(true);
  expect(unifiedConsentChoicesStore.choose).not.toHaveBeenCalled();
});

test('both rows say what they are, how they are given and how they are withdrawn', async () => {
  await open();
  expect(
    screen
      .getAllByRole('checkbox')
      .map(({ props }) => [props.accessibilityLabel, props.testID]),
  ).toEqual([
    ['필수, 외부 AI 전송 동의', `${transferRow}-checkbox`],
    ['필수, 개인정보 국외 이전 동의', `${row}-checkbox`],
  ]);
  expect(
    screen.getAllByRole('button').map(({ props }) => props.accessibilityLabel),
  ).toEqual([
    '외부 AI 전송 동의 전체 보기',
    '개인정보 국외 이전 동의 전체 보기',
  ]);
  for (const target of [row, transferRow].flatMap(id => [
    box(id),
    screen.getByTestId(`${id}-detail`),
  ]))
    expect(
      StyleSheet.flatten(target.props.style)?.minHeight,
    ).toBeGreaterThanOrEqual(44);
  expect(screen.getByTestId('unified-consent-caption')).toHaveTextContent(
    '동의는 모델 설정에서 모델을 저장할 때 해요. 선택을 풀면 그 동의만 철회돼요. 둘 중 하나라도 풀려 있으면 외부로 보내지 않아요.',
    { exact: true },
  );
  expect(screen.queryAllByRole('header')).toHaveLength(0);
  expect(
    screen.queryByText(/통합 동의|외부 전송 동의$|처리방침 확인|전문 보기/),
  ).toBeNull();
});

test.each([
  [true, true],
  [true, false],
  [false, true],
  [false, false],
])(
  'with a transfer consent %s and the overseas choice %s, each row shows its own state',
  async (transfer, overseas) => {
    await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
    await open(overseas, undefined, transfer);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    for (const [id, checked] of [
      [transferRow, transfer],
      [row, overseas],
    ] as const) {
      // A press only asks about a ticked row, and never ticks one.
      alert.mockClear();
      await fireEvent.press(box(id));
      expect(alert).toHaveBeenCalledTimes(checked ? 1 : 0);
      expect(state(id)).toEqual({ checked, disabled: !checked });
    }
    expect(unifiedConsentChoicesStore.choose).not.toHaveBeenCalled();
  },
);

test('each row follows its own stored state', async () => {
  const view = await open(true, undefined, false);
  await view.unmount();
  await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  await open(false, undefined, true);
  // A consent given elsewhere reaches its row alone, and one that cannot be read is not off.
  transfers.read = () => Promise.reject(new Error('Synthetic read failure'));
  await act(async () => transfers.notify());
  expect(screen.getByTestId('unified-consent-choice-error')).toBeTruthy();
  expect(state(transferRow)).toEqual({ checked: true, disabled: true });
  transfers.read = async () => false;
  await act(async () => transfers.notify());
  expect(screen.queryByTestId('unified-consent-choice-error')).toBeNull();
  expect(state(transferRow)).toEqual({ checked: false, disabled: true });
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
