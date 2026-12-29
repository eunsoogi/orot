import { mealPhotoSettingsFixture } from '../../../diet/testSupport/mealPhotoSettingsFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  chooseSystemOption,
  systemChoices,
} from '../../../layout/testSupport/systemSelectionTestSupport';
import { unifiedConsentChoicesStore } from '../../../storage/unifiedConsentChoices';
import { providerSelectionStore } from '../keychainSelectionStore';
import ProviderSelectionScreen from '../ProviderSelectionScreen';
import type { ProviderSelectionScreenNavigationState } from '../providerSelectionNavigationState';
import type { ProviderSelectionOption } from '../types';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../../agent/execution/overseasTransferSelection'),
);

const sheetRow = 'inference-disclosure-overseas-transfer-checkbox';
const pageRow = 'unified-consent-overseas-transfer-checkbox';
const confirm = 'provider-selection-confirm';
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(async () => {
  await f.reset();
  await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
});
afterAll(() => f.end());

const shown = () => screen.getByTestId(pageRow).props.accessibilityState;

/** The whole model settings page with one model chosen but not saved. */
async function openWithDraft(
  kind: 'conversation' | 'diet' | 'menu',
  option: ProviderSelectionOption,
) {
  const states: ProviderSelectionScreenNavigationState[] = [];
  const view = await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      featureSections
      options={[option]}
      requirements={{ inputTypes: ['text'], toolCalling: true }}
      selectionStore={providerSelectionStore}
      onSelectionCommitted={jest.fn()}
      onNavigationStateChange={state => states.push(state)}
    />,
  );
  const provider = kind + '-feature-model-provider';
  await waitFor(() => expect(screen.getByTestId(provider)).toBeEnabled());
  const family = systemChoices(provider).find(choice => !choice.disabled)!;
  await chooseSystemOption(provider, family.label);
  await chooseSystemOption(kind + '-feature-model-model', option.displayName);
  await waitFor(() => expect(screen.getByTestId(confirm)).toBeEnabled());
  await waitFor(() => expect(shown()?.disabled).toBe(false));
  return { view, state: () => states.at(-1) };
}
/** Confirms the withdrawal that the pressed control asks for. */
async function withdrawWith(testID: string) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(screen.getByTestId(testID));
  expect(alert).toHaveBeenCalledTimes(1);
  const buttons = alert.mock.calls[0]?.[2] ?? [];
  alert.mockRestore();
  await act(async () => {
    buttons.find(button => button.style === 'destructive')?.onPress?.();
  });
}

test.each(['diet', 'menu'] as const)(
  'the row follows the choice made on the %s sheet over the same page, and withdraws it',
  async kind => {
    const { view } = await openWithDraft(
      kind,
      await f.connect('anthropic-api'),
    );
    const meal = 'page-' + kind;
    await f.addMeal(meal);
    const send = () =>
      kind === 'diet' ? f.sortDay() : f.findMenu(meal, 'manual');
    expect(shown()?.checked).toBe(false);
    await f.confirm();
    await f.sheet();
    await fireEvent.press(screen.getByTestId(sheetRow));
    // The tick on the sheet is not a stored choice yet.
    expect(await unifiedConsentChoicesStore.read()).toMatchObject({
      overseasTransfer: false,
    });
    await f.allow();
    await waitFor(() => expect(screen.queryByTestId(confirm)).toBeNull());
    await waitFor(() =>
      expect(shown()).toMatchObject({ checked: true, disabled: false }),
    );
    await send();
    expect(f.requests).toHaveLength(1);

    // One press asks to withdraw; it does not select the row again.
    await withdrawWith(pageRow);
    await screen.findByTestId('inference-consent-cleared');
    expect(shown()).toMatchObject({ checked: false, disabled: false });
    expect(await unifiedConsentChoicesStore.read()).toMatchObject({
      overseasTransfer: false,
    });
    await send();
    expect(f.requests).toHaveLength(1);
    // The section of the saved model offers its consent again without a new visit.
    expect(
      await screen.findByTestId(
        (kind === 'diet' ? 'day' : 'menu') + '-photo-consent',
      ),
    ).toBeEnabled();
    await view.unmount();
  },
);

test('the page cannot be left while consent is cleared, and an unsaved model stays unsaved', async () => {
  const { view, state } = await openWithDraft(
    'conversation',
    await f.connect('anthropic-api'),
  );
  expect(state()).toMatchObject({
    hasPendingSelection: true,
    isSavingSelection: false,
  });
  let finish!: () => void;
  jest.spyOn(f.grants, 'clear').mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  await withdrawWith('inference-consent-clear');
  await waitFor(() => expect(finish).toBeDefined());
  expect(screen.getByTestId('inference-consent-clearing')).toBeTruthy();
  expect(shown()?.disabled).toBe(true);
  expect(state()).toMatchObject({
    hasPendingSelection: true,
    isSavingSelection: true,
  });
  await act(async () => finish());
  await screen.findByTestId('inference-consent-cleared');
  expect(state()).toMatchObject({
    hasPendingSelection: true,
    isSavingSelection: false,
  });
  expect(screen.getByTestId(confirm)).toBeEnabled();
  await view.unmount();
});
