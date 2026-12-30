import '../../../test-support/mocks/navigationLeaveRegistration';
import {
  open,
  overseas,
  row,
  transfer,
  privacyPageStores,
  withdraw,
} from '../testSupport/privacyPageStores';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  isMealRecordSharingOn,
  writeMealRecordSharing,
} from '../../agent/execution/mealRecordSharing';
import { mealMenuAutoAnalysisStore } from '../../diet/mealMenuAutoAnalysisSetting';
import { agreeToMealPhotos } from '../../diet/testSupport/agreeToMealPhotos';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import { mealRecordSharingStore } from '../../storage/mealRecordSharingStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';

const onSheet = ['transfer', 'overseas-transfer'].map(
  item => `inference-disclosure-${item}-checkbox`,
);
const f = privacyPageStores();

test('unticking overseas alone sends nothing, keeps every other stored value and asks for both at the next save', async () => {
  const option = await agreeToMealPhotos(f);
  await writeMealRecordSharing(true);
  await f.addMeal('withdrawn');
  let view = await open(true, true);
  await f.sortDay();
  expect(f.requests).toHaveLength(1);
  const others = async () => ({
    grant: await f.grants.read('conversation'),
    receipts: (
      await f.database.execute('SELECT * FROM inference_consent_receipts')
    ).rows,
    sharing: await mealRecordSharingStore.read(),
    analysis: await mealMenuAutoAnalysisStore.read(),
  });
  const before = await others();
  expect(before.sharing).toBe('on');
  // Never switched off, so a photo consent that counts turns it on.
  expect(before.analysis).toEqual({ state: 'unset' });
  expect(before.grant).not.toBeNull();

  await withdraw();
  await screen.findByTestId('inference-consent-cleared');
  const stopped = async () => {
    expect(row()).toEqual({ checked: false, disabled: true });
    expect(row(transfer)).toEqual({ checked: true, disabled: false });
    expect(await unifiedConsentChoicesStore.read()).toEqual({
      overseasTransfer: false,
    });
    expect(await others()).toEqual(before);
    await f.sortDay();
    for (const trigger of ['registration', 'manual'] as const)
      expect(await f.findMenu('withdrawn', trigger)).toBe('consent_required');
    expect(f.requests).toHaveLength(1);
  };
  await stopped();
  await view.unmount();

  // The same after a relaunch, and the consent cannot be given back here.
  view = await open(false, true);
  await fireEvent.press(screen.getByTestId(overseas));
  await stopped();
  await view.unmount();

  const { view: settings, saved } = await f.chooseConversation(option);
  await f.confirm();
  await f.sheet();
  for (const id of onSheet) expect(row(id)?.checked).toBe(false);
  await f.cancel();
  expect(await others()).toEqual(before);
  await f.confirm();
  await f.sheet();
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  await settings.unmount();
  // The switches are as the person left them.
  expect(await mealRecordSharingStore.read()).toBe('on');
  expect(await f.findMenu('withdrawn', 'registration')).toBe('ready');
});

test('unticking external AI alone stops every transfer, and the next save asks for both again', async () => {
  const option = await agreeToMealPhotos(f);
  await writeMealRecordSharing(true);
  await f.addMeal('external');
  let view = await open(true, true);
  await withdraw(transfer);
  await screen.findByTestId('inference-consent-cleared');
  expect(row(transfer)).toEqual({ checked: false, disabled: true });
  expect(row()).toEqual({ checked: true, disabled: false });
  await view.unmount();
  // The same after a relaunch, which knows only what was stored.
  view = await open(true, false);
  await view.unmount();
  const stopped = async () => {
    expect(await f.grants.read('conversation')).toBeNull();
    expect(await isMealRecordSharingOn()).toBe(false);
    expect(await mealMenuAutoAnalysisStore.read()).toEqual({ state: 'off' });
    await f.sortDay();
    expect(await f.findMenu('external', 'manual')).toBe('consent_required');
    expect(f.requests).toEqual([]);
  };
  await stopped();

  const { view: settings, saved } = await f.chooseConversation(option);
  await f.confirm();
  await f.sheet();
  for (const id of onSheet) expect(row(id)?.checked).toBe(false);
  // Either choice alone agrees to nothing.
  for (const id of onSheet) {
    await fireEvent.press(screen.getByTestId(id));
    expect(screen.getByTestId('inference-disclosure-allow')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('inference-disclosure-allow'));
    await fireEvent.press(screen.getByTestId(id));
  }
  await f.cancel();
  expect(saved).not.toHaveBeenCalled();
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: true,
  });
  await stopped();

  await f.confirm();
  await f.sheet();
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  await settings.unmount();
  view = await open(true, true);
  // A consent given later starts no sending by itself.
  expect(await isMealRecordSharingOn()).toBe(false);
  expect(await f.findMenu('external', 'registration')).toBe('disabled');
  expect(f.requests).toEqual([]);
  expect(await f.findMenu('external', 'manual')).toBe('ready');
  await view.unmount();
});

test.each([
  ['external AI', transfer, overseas, () => jest.spyOn(f.grants, 'clear')],
  [
    'overseas',
    overseas,
    transfer,
    () => jest.spyOn(unifiedConsentChoicesStore, 'choose'),
  ],
] as const)(
  'a withdrawal of %s that fails sends nothing, leaves the other row and can be tried again',
  async (name, id, other, step) => {
    await agreeToMealPhotos(f);
    await f.addMeal('failed-' + name);
    const view = await open(true, true);
    step().mockRejectedValueOnce(new Error('disk full'));
    await withdraw(id);
    expect(
      await screen.findByTestId('inference-consent-failed'),
    ).toHaveTextContent(
      '동의를 철회하지 못했어요. 자동 재사용은 중단했어요. 다시 시도해 주세요.',
    );
    for (const each of [id, other])
      expect(row(each)).toEqual({ checked: true, disabled: false });
    await f.sortDay();
    expect(await f.findMenu('failed-' + name, 'manual')).toBe(
      'consent_required',
    );
    expect(f.requests).toEqual([]);

    await withdraw(id);
    await screen.findByTestId('inference-consent-cleared');
    expect(row(id)).toEqual({ checked: false, disabled: true });
    expect(row(other)).toEqual({ checked: true, disabled: false });
    await view.unmount();
  },
);

test('the screen cannot be left while consent is cleared', async () => {
  const leave = jest.mocked(useNavigationLeaveStateRegistration);
  await agreeToMealPhotos(f);
  const view = await open(true, true);
  expect(leave).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: true, hasOngoingOperation: false }),
  );
  let finish!: () => void;
  jest.spyOn(f.grants, 'clear').mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  await withdraw(transfer);
  await waitFor(() => expect(finish).toBeDefined());
  expect(leave).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: false, hasOngoingOperation: true }),
  );
  await act(async () => finish());
  await screen.findByTestId('inference-consent-cleared');
  expect(leave).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: true, hasOngoingOperation: false }),
  );
  await view.unmount();
});
