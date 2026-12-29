import '../../../test-support/mocks/navigationLeaveRegistration';
import { mealPhotoSettingsFixture } from '../../diet/testSupport/mealPhotoSettingsFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  isMealRecordSharingOn,
  writeMealRecordSharing,
} from '../../agent/execution/mealRecordSharing';
import { agreeToMealPhotos } from '../../diet/testSupport/agreeToMealPhotos';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import ProviderSelectionScreen from '../../providers/selection/ProviderSelectionScreen';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { SettingsPrivacyConsentRoute } from '../SettingsPrivacyConsentRoute';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

const overseas = 'unified-consent-overseas-transfer-checkbox';
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(() => f.reset());
afterAll(() => f.end());

const row = () => screen.getByTestId(overseas).props.accessibilityState;
async function open() {
  const openPolicy = jest.fn();
  const view = await render(
    <SettingsPrivacyConsentRoute onOpenPrivacyPolicy={openPolicy} />,
  );
  await waitFor(() => expect(row()?.disabled).toBe(false));
  return { view, openPolicy };
}
/** Confirms the withdrawal that the pressed control asks for. */
async function withdrawWith(testID: string) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(screen.getByTestId(testID));
  const buttons = alert.mock.calls[0]?.[2] ?? [];
  alert.mockRestore();
  await act(async () => {
    buttons.find(button => button.style === 'destructive')?.onPress?.();
  });
}

test('the screen holds the whole management area and one row to the read-only notices', async () => {
  const { view, openPolicy } = await open();
  expect(
    screen.getByTestId('settings-privacy-consent-title'),
  ).toHaveTextContent('개인정보');
  expect(
    screen.getByText(
      '개인정보 처리방침 확인과 국외 이전 동의는 아래에서 각각 선택하고 철회할 수 있어요. 전문을 열거나 닫아도 선택 상태는 바뀌지 않아요.',
    ),
  ).toBeTruthy();
  for (const id of [
    'unified-consent-privacy-policy-checkbox',
    'unified-consent-privacy-policy-detail',
    overseas,
    'unified-consent-overseas-transfer-detail',
    'inference-consent-clear',
  ])
    expect(screen.getByTestId(id)).toBeTruthy();
  const policy = screen.getByTestId('settings-open-privacy-policy');
  expect(policy).toHaveProp('accessibilityLabel', '개인정보 처리방침');
  await fireEvent.press(policy);
  expect(openPolicy).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test('the model settings no longer show the management area', async () => {
  const view = await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      featureSections
      options={[await f.connect('anthropic-api')]}
      requirements={{ inputTypes: ['text'], toolCalling: true }}
      selectionStore={providerSelectionStore}
      onSelectionCommitted={jest.fn()}
    />,
  );
  await screen.findByTestId('feature-model-section-voice');
  expect(screen.queryByTestId('unified-consent-management')).toBeNull();
  expect(screen.queryByText('통합 동의')).toBeNull();
  await view.unmount();
});

test.each([overseas, 'inference-consent-clear'])(
  '%s withdraws the consent given on a sheet, and nothing is sent afterwards',
  async control => {
    await agreeToMealPhotos(f);
    await writeMealRecordSharing(true);
    const meal = `withdrawn-${control}`;
    await f.addMeal(meal);
    const { view } = await open();
    expect(row()?.checked).toBe(true);
    await f.sortDay();
    expect(f.requests).toHaveLength(1);

    await withdrawWith(control);
    await screen.findByTestId('inference-consent-cleared');
    expect(row()).toMatchObject({ checked: false, disabled: false });
    expect(await unifiedConsentChoicesStore.read()).toMatchObject({
      overseasTransfer: false,
    });
    expect(await f.grants.read('conversation')).toBeNull();
    expect(await isMealRecordSharingOn()).toBe(false);
    await f.sortDay();
    expect(await f.findMenu(meal, 'manual')).toBe('consent_required');
    expect(f.requests).toHaveLength(1);
    await view.unmount();
  },
);

test('the screen cannot be left while consent is cleared', async () => {
  const leave = jest.mocked(useNavigationLeaveStateRegistration);
  const { view } = await open();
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
  await withdrawWith('inference-consent-clear');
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
