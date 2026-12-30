import {
  openDisclosureFullText,
  agreeOnDisclosureSheet,
} from '../../../agent/execution/testSupport/consentSheet';
import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { isExactSelectedFilePermission } from '../../../agent/execution/selectedFileConsentScope';
import { createSelectedFileSettingsAuthorization } from '../../../ragConversation/conversationSelectedFileAuthorization';
import { apiKeyCredentialStore } from '../../apiKey/apiKeyCredentialStore';
import { providerSelectionStore } from '../keychainSelectionStore';
import { loadApiKeyCatalogOptions } from '../../apiKey/apiKeySelectionOptions';
import { photoSelection } from '../../apiKey/testSupport/apiKeyPhotoSelection';
import {
  syntheticApiHttp,
  syntheticGeminiCatalogModel,
  syntheticGeminiKey,
} from '../../apiKey/testSupport/syntheticApiHttp';

test('Gemini opens the same explicit file review and does not lend its grant to Anthropic', async () => {
  const { selected, descriptor, http } = photoSelection(
    'gemini-api',
    'offline',
  );
  const fixture = openSavedWebSettingsFixture(selected);
  const signal = new AbortController().signal;
  const catalog = syntheticApiHttp({
    status: 200,
    json: { models: [syntheticGeminiCatalogModel()] },
  });
  try {
    const credentials = apiKeyCredentialStore(descriptor);
    await credentials.saveKey(syntheticGeminiKey);
    const credential = await credentials.consentCredential();
    expect(credential).toBeTruthy();
    fixture.setEpoch(credential!.epoch);
    const [option] = (
      await loadApiKeyCatalogOptions(descriptor, {
        transport: catalog.transport,
        explicitRefreshProvider: descriptor.id,
      })
    ).options;
    expect(option?.modelId).toBe(fixture.selection.modelId);
    const view = await render(fixture.selectionView(false, option!));
    try {
      const tap = (id: string) => fireEvent.press(view.getByTestId(id));
      await tap('provider-option-0');
      expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
      expect(await fixture.reloaded.read('conversation')).toBeNull();
      await tap('provider-selection-confirm');
      const allow = await view.findByTestId('inference-disclosure-allow');
      expect(allow).toHaveProp('accessibilityLabel', '동의');
      expect(view.queryAllByRole('switch')).toHaveLength(0);
      expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
      expect(view.queryByTestId('settings-selected-file-consent')).toBeNull();
      await openDisclosureFullText();
      expect(view.getByTestId('inference-disclosure-scope')).toHaveTextContent(
        /Google Cloud API\(gemini-4-hydrogen\)/,
      );
      expect(view.getByTestId('inference-disclosure-scope')).toHaveTextContent(
        /PDF 또는 UTF-8 TXT 파일 원본/,
      );
      expect(
        view.getByTestId('inference-disclosure-scope'),
      ).not.toHaveTextContent(/사진 전송과는 별도로 허용해요/);
      expect(await fixture.reloaded.read('conversation')).toBeNull();
      await agreeOnDisclosureSheet();
      await waitFor(() => expect(fixture.commit).toHaveBeenCalledTimes(1));
      const saved = await fixture.reloaded.read('conversation');
      expect(saved?.identity.recipient).toBe('Google Gemini API');
      expect(saved?.permissions.some(isExactSelectedFilePermission)).toBe(true);
      const authorize = createSelectedFileSettingsAuthorization();
      expect(await authorize(selected, signal)).toBeTruthy();
      expect(
        await authorize(
          photoSelection('anthropic-api', 'offline').selected,
          signal,
        ),
      ).toBeNull();
      // A revocation after presentation must also win inside the writer's queue.
      await fixture.authority.revoke();
      await expect(
        saveModelSettingsConsent({
          slot: 'conversation',
          selection: fixture.selection,
          recipient: fixture.recipient,
          remote: true,
          store: providerSelectionStore,
          reviewedSelectedFileOption: option,
          selectedFileGeneration: saved!.identity.authorityGeneration,
          signal,
          isCurrent: () => true,
        }),
      ).rejects.toThrow('Consent authority owner unavailable');
      expect(await fixture.reloaded.read('conversation')).toEqual(saved);
      expect(await authorize(selected, signal)).toBeNull();
      expect(http.requests).toHaveLength(0);
      expect(catalog.requests.map(request => request.method)).toEqual(['GET']);
    } finally {
      await view.unmount();
    }
  } finally {
    fixture.sql.close();
  }
});
