import '../../../test-support/mocks/navigationLeaveRegistration';
import {
  open,
  overseas,
  row,
  transfer,
  privacyPageStores,
  withdraw,
} from '../testSupport/privacyPageStores';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { finishConsentReset } from '../../agent/execution/consentRevision';
import { agreeToMealPhotos } from '../../diet/testSupport/agreeToMealPhotos';
import { inferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';

const f = privacyPageStores();
afterEach(() => finishConsentReset());

const fail = {
  grants: () => jest.spyOn(f.grants, 'clear'),
  photos: () => jest.spyOn(inferenceConsentReceipts, 'clear'),
  choice: () => jest.spyOn(unifiedConsentChoicesStore, 'choose'),
};
const failing = (step: keyof typeof fail) =>
  fail[step]().mockRejectedValueOnce(new Error('disk full'));
const stopped = async (meal: string) => {
  await f.sortDay();
  for (const trigger of ['registration', 'manual'] as const)
    expect(await f.findMenu(meal, trigger)).not.toBe('ready');
  expect(f.requests).toEqual([]);
};
const stored = async () => ({
  grant: await f.grants.read('conversation'),
  choice: await unifiedConsentChoicesStore.read(),
  receipts: (
    await f.database.execute('SELECT * FROM inference_consent_receipts')
  ).rows,
});

test.each([
  ['the stored consents', 'grants', transfer, overseas],
  ['the photo consents', 'photos', transfer, overseas],
  ['the overseas choice', 'choice', overseas, transfer],
] as const)(
  'a withdrawal that cannot change %s sends nothing, also after a relaunch, and can be tried again there',
  async (_name, step, id, other) => {
    await agreeToMealPhotos(f);
    await f.addMeal('failed-' + step);
    let view = await open(true, true);
    failing(step);
    await withdraw(id);
    expect(
      await screen.findByTestId('inference-consent-failed'),
    ).toHaveTextContent(
      '동의를 철회하지 못했어요. 자동 재사용은 중단했어요. 다시 시도해 주세요.',
    );
    for (const each of [id, other])
      expect(row(each)).toEqual({ checked: true, disabled: false });
    await stopped('failed-' + step);
    await view.unmount();

    finishConsentReset();
    view = await open(true, true);
    await stopped('failed-' + step);
    // A cancelled confirmation changes neither consent, and sending stays stopped.
    const before = await stored();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    for (const each of [id, other])
      await fireEvent.press(screen.getByTestId(each));
    expect(alert).toHaveBeenCalledTimes(2);
    for (const [, , buttons] of alert.mock.calls)
      buttons?.find(button => button.style === 'cancel')?.onPress?.();
    alert.mockRestore();
    expect(await stored()).toEqual(before);
    await stopped('failed-' + step);

    await withdraw(id);
    await screen.findByTestId('inference-consent-cleared');
    expect(row(id)).toEqual({ checked: false, disabled: true });
    expect(row(other)).toEqual({ checked: true, disabled: false });
    await view.unmount();
    finishConsentReset();
    view = await open(id !== overseas, id !== transfer);
    await stopped('failed-' + step);
    await view.unmount();
  },
);

test.each(['photos', 'choice'] as const)(
  'after a relaunch with a failed withdrawal (%s) the next save asks for both, and only that consent sends again',
  async step => {
    const option = await agreeToMealPhotos(f);
    await f.addMeal('renewed-' + step);
    let view = await open(true, true);
    failing(step);
    await withdraw(step === 'choice' ? overseas : transfer);
    await screen.findByTestId('inference-consent-failed');
    await view.unmount();
    finishConsentReset();

    const { view: settings, saved } = await f.chooseConversation(option);
    await f.confirm();
    await f.sheet();
    for (const item of ['transfer', 'overseas-transfer'])
      expect(row(`inference-disclosure-${item}-checkbox`)?.checked).toBe(false);
    // The consent of the other row is not touched by a cancelled sheet.
    await f.cancel();
    const { grant, choice, receipts } = await stored();
    expect(choice.overseasTransfer).toBe(step === 'photos');
    expect(grant === null).toBe(step === 'photos');
    expect(receipts.length === 0).toBe(step === 'photos');
    await stopped('renewed-' + step);

    await f.confirm();
    await f.sheet();
    await f.allow();
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    await settings.unmount();
    finishConsentReset();
    view = await open(true, true);
    expect(await f.findMenu('renewed-' + step, 'manual')).toBe('ready');
    expect(f.requests.length).toBeGreaterThan(0);
    await view.unmount();
  },
);
