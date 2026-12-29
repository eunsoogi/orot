import {
  agreeOnDisclosureSheet,
  openDisclosureFullText,
} from '../../../agent/execution/testSupport/consentSheet';
import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { verifiedAnthropicSettingsCatalog } from '../testSupport/verifiedAnthropicSettingsCatalog';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import {
  beginConsentReset,
  finishConsentReset,
} from '../../../agent/execution/consentRevision';
import { directPhotoPermission } from '../../../agent/execution/directPhotoConsentScope';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import {
  isExactSelectedFilePermission,
  selectedFilePermissions,
} from '../../../agent/execution/selectedFileConsentScope';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import { createSelectedFileSettingsAuthorization } from '../../../ragConversation/conversationSelectedFileAuthorization';
import { photoSelection } from '../../apiKey/testSupport/apiKeyPhotoSelection';
import { providerSelectionStore } from '../keychainSelectionStore';

async function seedConsent(saved: boolean, joint = false) {
  const { selected, http, descriptor } = photoSelection(
    'anthropic-api',
    'offline',
  );
  const fixture = openSavedWebSettingsFixture(selected);
  const { selection, recipient } = fixture;
  const signal = new AbortController().signal;
  try {
    const catalog = await verifiedAnthropicSettingsCatalog(
      fixture,
      descriptor,
      selected.option.displayName,
    );
    if (joint) await calendarModelStore.save(fixture.calendarChoice);
    if (saved) {
      await saveModelSettingsConsent({
        slot: 'conversation',
        selection,
        recipient,
        remote: true,
        reviewedPhotoOption: catalog.option,
        reviewedSelectedFileOption: catalog.option,
        search: { web: false, medical: true },
        store: providerSelectionStore,
        signal,
        isCurrent: () => true,
      });
    }
    const before = await fixture.reloaded.read('conversation');
    const authorize = createSelectedFileSettingsAuthorization();
    expect(Boolean(await authorize(selected, signal))).toBe(saved);
    return {
      ...fixture,
      catalog,
      selectionView: () => fixture.selectionView(false, catalog.option),
      selected,
      signal,
      http,
      before,
      authorize,
    };
  } catch (error) {
    fixture.sql.close();
    throw error;
  }
}

test.each([
  { joint: false, cancel: false, retire: false },
  { joint: true, cancel: false, retire: false },
  { joint: false, cancel: true, retire: false },
  { joint: true, cancel: false, retire: true },
])(
  'unified consent grants selected-file scope in one tap without toggles (calendar $joint, cancel $cancel, retire $retire)',
  async ({ joint, cancel, retire }) => {
    const f = await seedConsent(false, joint);
    const { selectionView, selected, reloaded, signal } = f;
    const { authorize, before, commit, http, sql } = f;
    try {
      const view = await render(selectionView());
      try {
        const press = (id: string) => fireEvent.press(view.getByTestId(id));
        await press('provider-option-0');
        await waitFor(() =>
          expect(view.getByTestId('provider-selection-confirm')).toBeEnabled(),
        );
        await press('provider-selection-confirm');
        const allow = await view.findByTestId('inference-disclosure-allow');
        expect(allow).toHaveProp('accessibilityLabel', '동의');
        expect(view.queryAllByRole('switch')).toHaveLength(0);
        expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
        expect(view.queryByTestId('settings-selected-file-consent')).toBeNull();
        await openDisclosureFullText();
        const scope = view.getByTestId('inference-disclosure-scope');
        expect(scope).toHaveTextContent(
          /선택한 PDF 또는 UTF-8 TXT 파일 원본과 입력한 질문/,
        );
        expect(scope).not.toHaveTextContent(/사진 전송과는 별도로 허용해요/);
        expect(await reloaded.read('conversation')).toEqual(before);

        if (retire) {
          beginConsentReset();
          await f.authority.revoke();
          finishConsentReset();
        }
        if (cancel) await press('inference-disclosure-cancel');
        else await agreeOnDisclosureSheet();
        if (cancel || retire) {
          expect(commit).not.toHaveBeenCalled();
          expect(await reloaded.read('conversation')).toEqual(before);
          expect(await authorize(selected, signal)).toBeNull();
          expect(http.requests).toHaveLength(0);
          return;
        }
        await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
        const stored = await reloaded.read('conversation');
        expect(stored?.permissions).toContainEqual(directPhotoPermission);
        expect(stored?.permissions.some(isExactSelectedFilePermission)).toBe(
          true,
        );
        expect(await authorize(selected, signal)).toBeTruthy();
        expect(
          (await reloaded.read('conversation', 'medical-search'))?.identity
            .recipient,
        ).toBe('Europe PMC');
        expect(await reloaded.read('conversation', 'public-web')).toBeNull();
        const calendar = await reloaded.read('calendar');
        expect(Boolean(calendar)).toBe(joint);
        expect(
          calendar?.permissions.some(isExactSelectedFilePermission),
        ).not.toBe(true);
        expect(http.requests).toHaveLength(0);
        expect(f.catalog.requests.map(request => request.method)).toEqual([
          'GET',
        ]);

        // Revoking unified consent cleanly revokes selected-file authorization as well.
        await f.authority.revoke();
        expect(await authorize(selected, signal)).toBeNull();
      } finally {
        await view.unmount();
      }
    } finally {
      sql.close();
    }
  },
);

test('an existing grant without selected-file scope reopens unified consent and grants it in one tap', async () => {
  const { selected, http, descriptor } = photoSelection(
    'anthropic-api',
    'offline',
  );
  const fixture = openSavedWebSettingsFixture(selected);
  const signal = new AbortController().signal;
  try {
    const catalog = await verifiedAnthropicSettingsCatalog(
      fixture,
      descriptor,
      selected.option.displayName,
    );
    await saveModelSettingsConsent({
      slot: 'conversation',
      selection: fixture.selection,
      recipient: fixture.recipient,
      remote: true,
      reviewedPhotoOption: catalog.option,
      search: { web: false, medical: true },
      store: providerSelectionStore,
      signal,
      isCurrent: () => true,
    });
    const authorize = createSelectedFileSettingsAuthorization();
    expect(await authorize(selected, signal)).toBeNull();
    const view = await render(fixture.selectionView(false, catalog.option));
    try {
      await fireEvent.press(view.getByTestId('provider-option-0'));
      await waitFor(() =>
        expect(view.getByTestId('provider-selection-confirm')).toBeEnabled(),
      );
      await fireEvent.press(view.getByTestId('provider-selection-confirm'));
      expect(await view.findByTestId('inference-disclosure-allow')).toHaveProp(
        'accessibilityLabel',
        '동의',
      );
      expect(view.queryAllByRole('switch')).toHaveLength(0);
      await agreeOnDisclosureSheet();
      await waitFor(() => expect(fixture.commit).toHaveBeenCalledTimes(1));
      const stored = await fixture.reloaded.read('conversation');
      expect(stored?.permissions.some(isExactSelectedFilePermission)).toBe(
        true,
      );
      expect(await authorize(selected, signal)).toBeTruthy();
      expect(http.requests).toHaveLength(0);
    } finally {
      await view.unmount();
    }
  } finally {
    fixture.sql.close();
  }
});

test('a model without document input asks for the extracted text and never the original', async () => {
  const fixture = openSavedWebSettingsFixture();
  const signal = new AbortController().signal;
  try {
    const authorize = createSelectedFileSettingsAuthorization();
    const selected = {
      ...fixture.execution.selected,
      recipient: fixture.recipient,
    };
    expect(await authorize(selected, signal)).toBeNull();
    const view = await render(fixture.selectionView(false));
    try {
      await fireEvent.press(view.getByTestId('provider-option-0'));
      await waitFor(() =>
        expect(view.getByTestId('provider-selection-confirm')).toBeEnabled(),
      );
      await fireEvent.press(view.getByTestId('provider-selection-confirm'));
      await view.findByTestId('inference-disclosure-recipient');
      await openDisclosureFullText();
      const scope = view.getByTestId('inference-disclosure-full-text');
      expect(scope).toHaveTextContent(/이 기기가 뽑은 본문과 입력한 질문/);
      expect(scope).toHaveTextContent(/파일 원본은 보내지 않아요/);
      await agreeOnDisclosureSheet();
      await waitFor(() => expect(fixture.commit).toHaveBeenCalledTimes(1));
      const stored = await fixture.reloaded.read('conversation');
      expect(stored?.permissions.filter(isExactSelectedFilePermission)).toEqual(
        [selectedFilePermissions.extracted_text],
      );
      expect(await authorize(selected, signal)).toMatchObject({
        transfer: 'extracted_text',
      });
      await fixture.authority.revoke();
      expect(await authorize(selected, signal)).toBeNull();
    } finally {
      await view.unmount();
    }
  } finally {
    fixture.sql.close();
  }
});
