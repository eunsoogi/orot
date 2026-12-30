import { mealPhotoSettingsFixture } from '../../diet/testSupport/mealPhotoSettingsFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { SettingsPrivacyPolicyRoute } from '../SettingsPrivacyPolicyRoute';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

export const overseas = 'unified-consent-overseas-transfer-checkbox';
export const transfer = 'unified-consent-transfer-checkbox';

/** One database for the whole suite, emptied before each test. */
export function privacyPageStores() {
  const stores = {} as Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
  beforeAll(async () => {
    Object.assign(stores, await mealPhotoSettingsFixture());
  });
  beforeEach(() => stores.reset());
  afterAll(() => stores.end());
  return stores;
}

export const row = (id = overseas) =>
  screen.getByTestId(id).props.accessibilityState;
export async function open(checked = true, external = false) {
  const view = await render(<SettingsPrivacyPolicyRoute />);
  await waitFor(() => {
    expect(row()).toEqual({ checked, disabled: !checked });
    expect(row(transfer)).toEqual({ checked: external, disabled: !external });
  });
  return view;
}
export const select = () =>
  unifiedConsentChoicesStore.choose({ overseasTransfer: true });
/** Unticks a row and confirms the withdrawal. */
export async function withdraw(id = overseas) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(screen.getByTestId(id));
  const buttons = alert.mock.calls[0]?.[2] ?? [];
  alert.mockRestore();
  await act(async () => {
    buttons.find(button => button.style === 'destructive')?.onPress?.();
  });
}
