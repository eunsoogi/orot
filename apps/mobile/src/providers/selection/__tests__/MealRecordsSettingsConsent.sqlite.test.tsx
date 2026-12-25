import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { mealRecordPermissions } from '../../../agent/execution/conversationSettingsPermissions';
import { readMealRecordGrant } from '../../../agent/execution/mealRecordGrant';
import { productionSettingsConsentReadServices } from '../../../agent/execution/SettingsConsentReadServices';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { SettingsDietRecordSharingSection } from '../../../routes/SettingsDietRecordSharingSection';
import { providerSelectionStore } from '../keychainSelectionStore';
import { openDisclosureRows } from '../../../agent/execution/testSupport/openDisclosureRows';

// This fixture mounts the section directly; production Settings supplies the focused route.
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

const toggle = 'settings-diet-record-sharing-toggle';

test('Diet owns explicit meal review, durable switch and revocation, with no model write', async () => {
  const f = openSavedWebSettingsFixture();
  const { selection, recipient, reloaded, selectionView } = f;
  const signal = new AbortController().signal;
  await saveModelSettingsConsent({
    slot: 'conversation',
    selection,
    recipient,
    remote: true,
    search: { web: true, medical: true },
    store: providerSelectionStore,
    signal,
    isCurrent: () => true,
  });
  const spy = jest.spyOn(providerSelectionStore, 'save');
  const old = await reloaded.read('conversation');
  const web = await reloaded.read('conversation', 'public-web');
  const medical = await reloaded.read('conversation', 'medical-search');
  const view = await render(selectionView());
  try {
    await fireEvent.press(view.getByTestId('provider-option-0'));
    expect(view.queryByTestId(toggle)).toBeNull();
    const showDiet = async () => {
      await view.rerender(<SettingsDietRecordSharingSection />);
      await waitFor(() =>
        expect(view.getByTestId(toggle)).toHaveProp('disabled', false),
      );
    };
    await showDiet();
    const set = (next: boolean) =>
      fireEvent(view.getByTestId(toggle), 'valueChange', next);
    await set(true);
    await view.findByTestId('inference-disclosure-scope');
    await openDisclosureRows();
    expect(view.getByTestId('inference-disclosure-scope')).toHaveTextContent(
      /식사 시각, 끼니, 메뉴 이름.*글로만.*사진이나 대화 사진을 보내지 않아요/,
    );
    expect(await reloaded.read('conversation')).toEqual(old);
    await fireEvent.press(view.getByTestId('inference-disclosure-cancel'));
    expect(await reloaded.read('conversation')).toEqual(old);
    await set(true);
    await fireEvent.press(
      await view.findByTestId('inference-disclosure-allow'),
    );
    await waitFor(() =>
      expect(view.getByTestId(toggle)).toHaveProp('value', true),
    );
    const approved = await reloaded.read('conversation');
    expect(approved?.permissions).toEqual([
      ...(old?.permissions ?? []),
      ...mealRecordPermissions,
    ]);
    expect(
      (await reloaded.read('conversation', 'public-web'))?.permissions,
    ).toEqual(web?.permissions);
    expect(
      (await reloaded.read('conversation', 'medical-search'))?.permissions,
    ).toEqual(medical?.permissions);
    const witnessed = await readMealRecordGrant(
      productionSettingsConsentReadServices,
      selection,
      signal,
    );
    expect(witnessed?.isCurrent()).toBe(true);
    await view.rerender(selectionView());
    await showDiet();
    expect(view.getByTestId(toggle)).toHaveProp('value', true);
    await set(false);
    await waitFor(() =>
      expect(view.getByTestId(toggle)).toHaveProp('value', false),
    );
    await waitFor(() =>
      expect(view.getByTestId(toggle)).toHaveProp('disabled', false),
    );
    expect(witnessed?.isCurrent()).toBe(false);
    expect((await reloaded.read('conversation'))?.permissions).toEqual(
      old?.permissions,
    );
    expect(view.queryByTestId('inference-disclosure-sheet')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(await providerSelectionStore.load()).toEqual(selection);
    await set(true);
    await view.findByTestId('inference-disclosure-allow');
    await act(() =>
      providerSelectionStore.save({ ...selection, modelId: 'different' }),
    );
    expect(view.queryByTestId('inference-disclosure-sheet')).toBeNull();
    expect(view.queryByTestId(toggle)).toBeNull();
    const unavailable = view.getByTestId(
      'settings-diet-record-sharing-unavailable-toggle',
    );
    expect(unavailable).toBeDisabled();
    await fireEvent.press(unavailable);
    expect(view.queryByTestId('inference-disclosure-sheet')).toBeNull();
    expect((await reloaded.read('conversation'))?.permissions).toEqual(
      old?.permissions,
    );
  } finally {
    spy.mockRestore();
    await view.unmount();
    f.sql.close();
  }
});
