import {
  open,
  openNotice,
  openTransferNotice,
  reset,
  state,
  stored,
  transferRow,
  transfers,
  untick,
  withdrawOverseas,
} from '../testSupport/consentManagementFixture';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { unifiedConsentChoicesStore } from '../../../storage/unifiedConsentChoices';
import { beginConsentReset, finishConsentReset } from '../consentRevision';
import { UnifiedConsentManagementSection } from '../UnifiedConsentManagementSection';

test('unticking asks first, then withdraws and shows its progress and result', async () => {
  const onClearingChange = jest.fn();
  let finish!: () => void;
  withdrawOverseas.mockImplementation(async () => {
    await new Promise<void>(resolve => {
      finish = resolve;
    });
    await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  });
  await open(true, onClearingChange);
  const first = await untick();
  expect(first.texts).toEqual([
    '개인정보 국외 이전 동의를 철회할까요?',
    '개인정보 국외 이전 동의를 철회하고, 진행 중인 자동 승인을 무효화해요. 외부 AI 전송 동의는 바뀌지 않아요. 진료 기록이나 다른 앱 자료는 삭제되지 않아요. 다음 외부 전송 전에 모델 설정에서 다시 동의해 주세요.',
    '취소',
    '동의 철회',
  ]);
  await first.cancel();
  expect(state()).toEqual({ checked: true, disabled: false });
  expect(withdrawOverseas).not.toHaveBeenCalled();
  expect(await stored()).toEqual({ overseasTransfer: true });

  await (await untick()).confirm();
  expect(withdrawOverseas).toHaveBeenCalledTimes(1);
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
  // Only its own consent is gone.
  expect(reset).not.toHaveBeenCalled();
  expect(state(transferRow)).toEqual({ checked: true, disabled: false });
});

test('unticking the external AI row withdraws every transfer consent and keeps the overseas one', async () => {
  await open();
  const first = await untick(transferRow);
  expect(first.texts).toEqual([
    '외부 AI 전송 동의를 철회할까요?',
    '외부 AI 전송 동의를 철회하고, 진행 중인 자동 승인을 무효화해요. 개인정보 국외 이전 동의는 바뀌지 않아요. 진료 기록이나 다른 앱 자료는 삭제되지 않아요. 다음 외부 전송 전에 모델 설정에서 다시 동의해 주세요.',
    '취소',
    '동의 철회',
  ]);
  await first.cancel();
  expect(reset).not.toHaveBeenCalled();
  expect(state(transferRow)?.checked).toBe(true);
  await (await untick(transferRow)).confirm();
  expect(reset).toHaveBeenCalledTimes(1);
  expect(withdrawOverseas).not.toHaveBeenCalled();
  expect(await screen.findByTestId('inference-consent-cleared')).toBeTruthy();
  expect(state(transferRow)).toEqual({ checked: false, disabled: true });
  expect(state()).toEqual({ checked: true, disabled: false });
});

test('the row stays ticked until its whole withdrawal is stored, so it can be tried again', async () => {
  const store = unifiedConsentChoicesStore;
  reset.mockImplementationOnce(async () => {
    beginConsentReset('transfers');
    // Nothing that counts is left, but a step failed.
    transfers.read = async () => false;
    throw new Error('Synthetic write failure');
  });
  await store.choose({ overseasTransfer: false });
  const view = await open(false, undefined, true);
  await (await untick(transferRow)).confirm();
  const failed =
    '동의를 철회하지 못했어요. 자동 재사용은 중단했어요. 다시 시도해 주세요.';
  expect(screen.getByRole('alert')).toHaveTextContent(failed);
  expect(state(transferRow)).toEqual({ checked: true, disabled: false });
  // The other row keeps its own state.
  expect(state()).toEqual({ checked: false, disabled: true });
  await view.unmount();

  // Coming back to the page keeps the way to finish it.
  await render(
    <UnifiedConsentManagementSection
      onOpenOverseasNotice={openNotice}
      onOpenTransferNotice={openTransferNotice}
    />,
  );
  await waitFor(() =>
    expect(state(transferRow)).toEqual({ checked: true, disabled: false }),
  );
  reset.mockImplementationOnce(async () => finishConsentReset('transfers'));
  await (await untick(transferRow)).confirm();
  expect(reset).toHaveBeenCalledTimes(2);
  expect(state(transferRow)).toEqual({ checked: false, disabled: true });
});
