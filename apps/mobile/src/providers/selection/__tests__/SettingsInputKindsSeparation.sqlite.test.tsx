import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { canDiscloseAnalysisPhoto } from '../../../agent/execution/analysisPhotoScope';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { isExactSelectedFilePermission } from '../../../agent/execution/selectedFileConsentScope';
import type { SettingsConsentPermission } from '../../../agent/execution/settingsConsentGrant';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import { createSelectedFileSettingsAuthorization } from '../../../ragConversation/conversationSelectedFileAuthorization';
import { verifiedAnthropicSettingsCatalog } from '../testSupport/verifiedAnthropicSettingsCatalog';
import { photoSelection } from '../../apiKey/testSupport/apiKeyPhotoSelection';
import { SettingsDietRecordSharingSection } from '../../../routes/SettingsDietRecordSharingSection';
import { providerSelectionStore } from '../keychainSelectionStore';

// This fixture mounts the section directly; production Settings supplies the focused route.
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

const meal = (rows: readonly SettingsConsentPermission[] = []) =>
  rows.some(row => row.dataCategories.includes('meal_records'));
const file = (rows: readonly SettingsConsentPermission[] = []) =>
  rows.some(isExactSelectedFilePermission);
const image = (rows: readonly SettingsConsentPermission[] = []) =>
  rows.some(row => row.dataCategories.includes('sent_conversation_image'));

// Independent Settings screens preserve each scope without widening any other grant.
test.each([
  { meals: false, files: true, joint: false },
  { meals: true, files: false, joint: false },
  { meals: true, files: true, joint: false },
  { meals: false, files: true, joint: true },
  { meals: true, files: false, joint: true },
  { meals: true, files: true, joint: true },
])(
  'meal $meals and file $files stay separate after saving and reopening (calendar $joint)',
  async ({ meals, files, joint }) => {
    const { selected, http, descriptor } = photoSelection(
      'anthropic-api',
      'offline',
    );
    const f = openSavedWebSettingsFixture(selected);
    const { selection, recipient, reloaded, commit, selectionView } = f;
    const signal = new AbortController().signal;
    try {
      const catalog = await verifiedAnthropicSettingsCatalog(
        f,
        descriptor,
        selected.option.displayName,
      );
      const { option } = catalog;
      if (joint) await calendarModelStore.save(f.calendarChoice);
      await saveModelSettingsConsent({
        slot: 'conversation',
        selection,
        recipient,
        remote: true,
        search: { web: false, medical: true },
        store: providerSelectionStore,
        signal,
        isCurrent: () => true,
      });
      const old = await reloaded.read('conversation');
      expect(meal(old?.permissions)).toBe(false);
      expect(file(old?.permissions)).toBe(false);
      const view = await render(selectionView(false, option));
      try {
        const press = (id: string) => fireEvent.press(view.getByTestId(id));
        const open = async () => {
          await press('provider-option-0');
          await waitFor(() =>
            expect(
              view.getByTestId('provider-selection-confirm'),
            ).toBeEnabled(),
          );
        };
        await open();
        expect(
          view.queryByTestId('settings-diet-record-sharing-toggle'),
        ).toBeNull();
        expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
        await press('provider-selection-confirm');
        const toggle = await view.findByTestId(
          'settings-consent-selected-file',
        );
        expect(toggle.props.value).toBe(false);
        if (files) await fireEvent(toggle, 'valueChange', true);
        const scope = view.getByTestId('inference-disclosure-scope');
        const mealCopy = /식단 기록/;
        const fileCopy = /PDF 또는 UTF-8 TXT/;
        expect(scope).not.toHaveTextContent(mealCopy);
        expect(scope).not.toHaveTextContent(fileCopy);
        expect(
          view.getByTestId('settings-selected-file-consent'),
        ).toHaveTextContent(fileCopy);
        await press('inference-disclosure-allow');
        await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

        if (meals) {
          await view.rerender(<SettingsDietRecordSharingSection />);
          await waitFor(() =>
            expect(
              view.getByTestId('settings-diet-record-sharing-toggle'),
            ).toBeEnabled(),
          );
          await fireEvent(
            view.getByTestId('settings-diet-record-sharing-toggle'),
            'valueChange',
            true,
          );
          expect(
            await view.findByTestId('inference-disclosure-scope'),
          ).toHaveTextContent(mealCopy);
          await press('inference-disclosure-allow');
          await waitFor(() =>
            expect(
              view.getByTestId('settings-diet-record-sharing-toggle'),
            ).toHaveProp('value', true),
          );
        }
        const saved = await reloaded.read('conversation');
        expect(meal(saved?.permissions)).toBe(meals);
        expect(file(saved?.permissions)).toBe(files);
        // Image use follows the image-capable Settings disclosure alone.
        expect(image(saved?.permissions)).toBe(
          canDiscloseAnalysisPhoto(option),
        );
        const authorize = createSelectedFileSettingsAuthorization();
        expect(Boolean(await authorize(selected, signal))).toBe(files);
        for (const domain of ['public-web', 'medical-search'] as const) {
          const rows = (await reloaded.read('conversation', domain))
            ?.permissions;
          expect([meal(rows), file(rows), image(rows)]).toEqual([
            false,
            false,
            false,
          ]);
        }
        const calendar = await reloaded.read('calendar');
        expect(Boolean(calendar)).toBe(joint);
        expect([
          meal(calendar?.permissions),
          file(calendar?.permissions),
          image(calendar?.permissions),
        ]).toEqual([false, false, false]);
        expect(http.requests).toHaveLength(0);

        // Reopening shows each saved choice on its own switch.
        const cached = await catalog.reopen();
        expect(cached?.modelId).toBe(option.modelId);
        await view.rerender(selectionView(false, cached));
        expect(catalog.requests.map(request => request.method)).toEqual([
          'GET',
        ]);
        await open();
        expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
        await press('provider-selection-confirm');
        expect(
          (await view.findByTestId('settings-consent-selected-file')).props
            .value,
        ).toBe(files);
        await press('inference-disclosure-cancel');
        expect(
          view.queryByTestId('settings-diet-record-sharing-toggle'),
        ).toBeNull();
        await view.rerender(<SettingsDietRecordSharingSection />);
        await waitFor(() =>
          expect(
            view.getByTestId('settings-diet-record-sharing-toggle'),
          ).toBeEnabled(),
        );
        expect(
          view.getByTestId('settings-diet-record-sharing-toggle'),
        ).toHaveProp('value', meals);
        expect(await reloaded.read('conversation')).toEqual(saved);
        expect(http.requests).toHaveLength(0);
      } finally {
        await view.unmount();
      }
    } finally {
      f.sql.close();
    }
  },
);
