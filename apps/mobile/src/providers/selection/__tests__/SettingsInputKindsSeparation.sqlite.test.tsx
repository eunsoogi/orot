import {
  agreeOnDisclosureSheet,
  openDisclosureFullText,
} from '../../../agent/execution/testSupport/consentSheet';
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

// Unified model consent grants file and photo scopes in one tap while keeping Diet record sharing separate.
test.each([
  { meals: false, joint: false },
  { meals: true, joint: false },
  { meals: false, joint: true },
  { meals: true, joint: true },
])(
  'unified consent grants selected files in one tap while keeping meal $meals separate (calendar $joint)',
  async ({ meals, joint }) => {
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
        expect(
          await view.findByTestId('inference-disclosure-allow'),
        ).toHaveProp('accessibilityLabel', '동의');
        expect(view.queryAllByRole('switch')).toHaveLength(0);
        await openDisclosureFullText();
        const scope = view.getByTestId('inference-disclosure-scope');
        const mealCopy = /식단 기록/;
        const fileCopy = /PDF 또는 UTF-8 TXT/;
        expect(scope).not.toHaveTextContent(mealCopy);
        expect(scope).toHaveTextContent(fileCopy);
        expect(scope).not.toHaveTextContent(/사진 전송과는 별도로 허용해요/);
        await agreeOnDisclosureSheet();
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
          await view.findByTestId('inference-disclosure-recipient');
          await openDisclosureFullText();
          expect(
            view.getByTestId('inference-disclosure-scope'),
          ).toHaveTextContent(mealCopy);
          await agreeOnDisclosureSheet();
          await waitFor(() =>
            expect(
              view.getByTestId('settings-diet-record-sharing-toggle'),
            ).toHaveProp('value', true),
          );
        }
        const saved = await reloaded.read('conversation');
        expect(meal(saved?.permissions)).toBe(meals);
        expect(file(saved?.permissions)).toBe(true);
        // Image use follows the image-capable Settings disclosure alone.
        expect(image(saved?.permissions)).toBe(
          canDiscloseAnalysisPhoto(option),
        );
        const authorize = createSelectedFileSettingsAuthorization();
        expect(Boolean(await authorize(selected, signal))).toBe(true);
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

        // Reopening Diet section still shows saved meal sharing state without altering file consent.
        const cached = await catalog.reopen();
        expect(cached?.modelId).toBe(option.modelId);
        await view.rerender(selectionView(false, cached));
        expect(catalog.requests.map(request => request.method)).toEqual([
          'GET',
        ]);
        expect(view.queryAllByRole('switch')).toHaveLength(0);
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
