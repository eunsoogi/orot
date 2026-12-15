import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { mealRecordPermissions } from '../../../agent/execution/conversationSettingsPermissions';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import { providerSelectionStore } from '../keychainSelectionStore';

const toggle = 'settings-consent-mealRecords';
const confirm = 'provider-selection-confirm';

test.each([false, true])(
  'a new Settings meal choice requires review, survives reopening and can be removed (joint: %s)',
  async joint => {
    const f = openSavedWebSettingsFixture();
    const { selection, recipient, reloaded, commit, selectionView } = f;
    try {
      if (joint) await calendarModelStore.save(f.calendarChoice);
      await saveModelSettingsConsent({
        slot: 'conversation',
        selection,
        recipient,
        remote: true,
        search: { web: true, medical: true },
        store: providerSelectionStore,
        signal: new AbortController().signal,
        isCurrent: () => true,
      });
      const old = await reloaded.read('conversation');
      expect(
        old?.permissions.some(row =>
          row.dataCategories.includes('meal_records'),
        ),
      ).toBe(false);
      const view = await render(selectionView());
      try {
        const press = (id: string) => fireEvent.press(view.getByTestId(id));
        const choose = async (checked: boolean) => {
          await press('provider-option-0');
          await waitFor(() => expect(view.getByTestId(confirm)).toBeEnabled());
          expect(view.getByTestId(toggle).props.value).toBe(checked);
        };
        const allow = async () => {
          await press(confirm);
          await fireEvent.press(
            await view.findByTestId('inference-disclosure-allow'),
          );
        };
        await choose(false);
        if (!joint) {
          // Same ordinary selection, with every pre-existing choice already reviewed.
          await press(confirm);
          await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
          expect(view.queryByTestId('inference-disclosure-sheet')).toBeNull();
          expect(await reloaded.read('conversation')).toEqual(old);
          await view.rerender(selectionView());
          await choose(false);
          commit.mockClear();
        }
        await fireEvent(view.getByTestId(toggle), 'valueChange', true);
        expect(await reloaded.read('conversation')).toEqual(old);
        await press(confirm);
        expect(
          await view.findByTestId('inference-disclosure-scope'),
        ).toHaveTextContent(
          /식단 기록.*식사 시각, 끼니, 메뉴 이름.*글로만.*식단 사진과 대화에 첨부한 사진은 이 용도로 보내지 않아요/,
        );
        await press('inference-disclosure-cancel');
        expect(await reloaded.read('conversation')).toEqual(old);
        await allow();
        await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
        const saved = await reloaded.read('conversation');
        expect(saved?.catalogVersion).toBe(old?.catalogVersion);
        expect(saved?.permissions).toEqual([
          ...(old?.permissions ?? []),
          ...mealRecordPermissions,
        ]);
        for (const domain of ['public-web', 'medical-search'] as const) {
          const grant = await reloaded.read('conversation', domain);
          expect(
            grant?.permissions.some(row =>
              row.dataCategories.includes('meal_records'),
            ),
          ).toBe(false);
        }
        if (joint) {
          const calendar = await reloaded.read('calendar');
          expect(
            calendar?.permissions.some(row =>
              row.dataCategories.includes('meal_records'),
            ),
          ).toBe(false);
        }
        await view.rerender(selectionView());
        await choose(true);
        await press(confirm);
        await waitFor(() => expect(commit).toHaveBeenCalledTimes(2));
        expect(view.queryByTestId('inference-disclosure-sheet')).toBeNull();
        expect(await reloaded.read('conversation')).toEqual(saved);
        await view.rerender(selectionView());
        await choose(true);
        await fireEvent(view.getByTestId(toggle), 'valueChange', false);
        await allow();
        await waitFor(() => expect(commit).toHaveBeenCalledTimes(3));
        expect((await reloaded.read('conversation'))?.permissions).toEqual(
          old?.permissions,
        );
      } finally {
        await view.unmount();
      }
    } finally {
      f.sql.close();
    }
  },
);

test('a feature picker cannot grant the optional model permission', async () => {
  const f = openSavedWebSettingsFixture();
  try {
    const view = await render(f.selectionView(true));
    try {
      await fireEvent.press(view.getByTestId('provider-option-0'));
      expect(view.queryByTestId(toggle)).toBeNull();
      await fireEvent.press(view.getByTestId(confirm));
      await waitFor(() => expect(f.commit).toHaveBeenCalledTimes(1));
      const saved = await f.reloaded.read('conversation');
      expect(
        saved?.permissions.some(row =>
          row.dataCategories.includes('meal_records'),
        ),
      ).toBe(false);
    } finally {
      await view.unmount();
    }
  } finally {
    f.sql.close();
  }
});
