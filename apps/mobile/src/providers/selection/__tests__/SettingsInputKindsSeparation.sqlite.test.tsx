import {
  agreeOnDisclosureSheet,
  openDisclosureFullText,
} from '../../../agent/execution/testSupport/consentSheet';
import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { canDiscloseAnalysisPhoto } from '../../../agent/execution/analysisPhotoScope';
import { isMealRecordSharingOn } from '../../../agent/execution/mealRecordSharing';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { isExactSelectedFilePermission } from '../../../agent/execution/selectedFileConsentScope';
import type { SettingsConsentPermission } from '../../../agent/execution/settingsConsentGrant';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import { createSelectedFileSettingsAuthorization } from '../../../ragConversation/conversationSelectedFileAuthorization';
import { verifiedAnthropicSettingsCatalog } from '../testSupport/verifiedAnthropicSettingsCatalog';
import { photoSelection } from '../../apiKey/testSupport/apiKeyPhotoSelection';
import { providerSelectionStore } from '../keychainSelectionStore';

const meal = (rows: readonly SettingsConsentPermission[] = []) =>
  rows.some(row => row.dataCategories.includes('meal_records'));
const file = (rows: readonly SettingsConsentPermission[] = []) =>
  rows.some(isExactSelectedFilePermission);
const image = (rows: readonly SettingsConsentPermission[] = []) =>
  rows.some(row => row.dataCategories.includes('sent_conversation_image'));

// One consent of the Conversation model names meal records, files and photos in one tap.
// Whether meal records go along is a switch of its own in the diet settings.
test.each([{ joint: false }, { joint: true }])(
  'unified consent grants meal records and selected files in one tap (calendar $joint)',
  async ({ joint }) => {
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
        expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
        await press('provider-selection-confirm');
        expect(
          await view.findByTestId('inference-disclosure-allow'),
        ).toHaveProp('accessibilityLabel', '동의');
        expect(view.queryAllByRole('switch')).toHaveLength(0);
        await openDisclosureFullText();
        const scope = view.getByTestId('inference-disclosure-scope');
        const mealCopy = /식단 기록 공유를 켰을 때만 보내요/;
        const fileCopy = /PDF 또는 UTF-8 TXT/;
        expect(scope).toHaveTextContent(mealCopy);
        expect(scope).toHaveTextContent(fileCopy);
        expect(scope).not.toHaveTextContent(/사진 전송과는 별도로 허용해요/);
        await agreeOnDisclosureSheet();
        await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

        const saved = await reloaded.read('conversation');
        expect(meal(saved?.permissions)).toBe(true);
        expect(await isMealRecordSharingOn()).toBe(false);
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

        // Reopening the settings alters no consent.
        const cached = await catalog.reopen();
        expect(cached?.modelId).toBe(option.modelId);
        await view.rerender(selectionView(false, cached));
        expect(catalog.requests.map(request => request.method)).toEqual([
          'GET',
        ]);
        expect(view.queryAllByRole('switch')).toHaveLength(0);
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
