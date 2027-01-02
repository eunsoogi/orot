import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/liveVoiceRuntime';
import {
  featureSettingsRoute,
  mockSettingsRandom,
} from '../testSupport/settingsFeatureStoreRoute';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { setGenericPassword } from '../../storage/deviceKeychain';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import { readSettingsVoicePairSelection } from '../../storage/settingsVoicePairSelection';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';

import {
  installSyntheticKeychain,
  publishSavedPair,
} from '../testSupport/settingsVoiceReopenFixture';

test('cold GPT-Live and Luna edit both native menus, save exactly once, reopen and reject a rotated account', async () => {
  const db = openSqliteTestDatabase(':memory:');
  const grants = createSettingsConsentStorage(db.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db.database);
  jest.mocked(settingsConsentRepository).mockResolvedValue(grants);
  installSyntheticKeychain();
  const random = mockSettingsRandom();
  const requests = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('unexpected request'));
  const alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const open = async () => {
    const view = await render(featureSettingsRoute());
    await openFeatureModelChoices('voice', 'OpenAI API');
    await waitFor(() =>
      expect(screen.getByTestId('live-voice-language')).toBeEnabled(),
    );
    return view;
  };
  try {
    const pair = await publishSavedPair(grants, 'gpt-6-luna');
    const audio = await grants.read('voice');
    const tools = await grants.read('voice-responses');
    const before = await readSettingsVoicePairSelection(db.database);
    const first = await open();
    expect(screen.getByTestId('voice-feature-model-model')).toHaveProp(
      'accessibilityValue',
      { text: 'GPT-Live-1.1' },
    );
    expect(screen.getByTestId('voice-feature-model-tool')).toHaveProp(
      'accessibilityValue',
      { text: 'GPT-6 Luna' },
    );
    expect(screen.getByTestId('live-voice-language')).toHaveProp(
      'accessibilityValue',
      { text: '한국어' },
    );
    expect(screen.getByTestId('live-voice-voice')).toHaveProp(
      'accessibilityValue',
      { text: '노을 (한국어)' },
    );
    expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
    await chooseSystemOption('live-voice-language', '영어');
    await chooseSystemOption('live-voice-voice', 'Quartz (호주 영어)');
    expect(
      (await voiceSettingsStore.loadCommittedVoicePair())?.preferences.voice,
    ).toBe('noeul');
    await fireEvent.press(screen.getByTestId('voice-settings-save'));
    await waitFor(async () =>
      expect(
        (await voiceSettingsStore.loadCommittedVoicePair())?.preferences,
      ).toEqual({ schema: 1, language: 'en', voice: 'quartz' }),
    );
    await waitFor(() => expect(alerts).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
    expect(await readSettingsVoicePairSelection(db.database)).toEqual(before);
    expect(await grants.read('voice')).toEqual(audio);
    expect(await grants.read('voice-responses')).toEqual(tools);
    await first.unmount();
    const reopened = await open();
    expect(screen.getByTestId('live-voice-language')).toHaveProp(
      'accessibilityValue',
      { text: '영어' },
    );
    expect(screen.getByTestId('live-voice-voice')).toHaveProp(
      'accessibilityValue',
      { text: 'Quartz (호주 영어)' },
    );
    await chooseSystemOption('live-voice-language', '한국어');
    await chooseSystemOption('live-voice-voice', '노을 (한국어)');
    const oldAccount = await voiceSettingsStore.accountStatus();
    const oldPair = await voiceSettingsStore.loadCommittedVoicePair();
    await act(async () => {
      const retire = apiCredentialMutation.begin();
      try {
        await fireEvent.press(screen.getByTestId('voice-settings-save'));
      } finally {
        retire();
      }
    });
    expect(
      (await voiceSettingsStore.loadCommittedVoicePair())?.preferences.voice,
    ).toBe('quartz');
    await act(() =>
      voiceSettingsStore.setAccountKey('synthetic-other-account'),
    );
    await expect(
      voiceSettingsStore.saveCommittedVoicePairPreferences(
        oldPair!,
        oldAccount.revision,
        { schema: 1, language: 'ko', voice: 'noeul' },
        () => true,
      ),
    ).rejects.toThrow('Voice preference owner unavailable');
    expect(await readSettingsVoicePairSelection(db.database)).toEqual(before);
    expect(screen.getByTestId('live-voice-language')).toBeDisabled();
    expect(screen.getByTestId('live-voice-voice')).toBeDisabled();
    expect(await voiceSettingsStore.consentAccountEpoch(false)).not.toBe(
      pair.credentialEpoch,
    );
    expect(requests).not.toHaveBeenCalled();
    expect(alerts).toHaveBeenCalledTimes(1);
    await reopened.unmount();
  } finally {
    alerts.mockRestore();
    requests.mockRestore();
    random.mockRestore();
    db.close();
  }
});

test('restores the exact saved preference when central revocation lands during the native write', async () => {
  const db = openSqliteTestDatabase(':memory:');
  const grants = createSettingsConsentStorage(db.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db.database);
  jest.mocked(settingsConsentRepository).mockResolvedValue(grants);
  installSyntheticKeychain();
  const random = mockSettingsRandom();
  const alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await publishSavedPair(grants, 'gpt-6-luna');
    const expected = await voiceSettingsStore.loadCommittedVoicePair();
    if (!expected) throw new Error('missing committed fixture');
    const { revision } = await voiceSettingsStore.accountStatus();
    const pin = await voiceSettingsStore.captureVoicePairPublication(
      expected.pair,
      revision,
    );
    if (!pin) throw new Error('missing owner fence');
    const set = jest.mocked(setGenericPassword);
    const original = set.getMockImplementation()!;
    let release!: () => void;
    let entered!: () => void;
    const writing = new Promise<void>(resolve => {
      entered = resolve;
    });
    set.mockImplementationOnce(async (...args) => {
      await new Promise<void>(resolve => {
        release = resolve;
        entered();
      });
      return original(...args);
    });
    const save = voiceSettingsStore.saveCommittedVoicePairPreferences(
      expected,
      revision,
      { schema: 1, language: 'en', voice: 'quartz' },
      pin,
    );
    const outcome = save.catch((error: unknown) => error);
    await writing;
    const owner = settingsConsentAuthority('voice-responses');
    await owner.revoke();
    release();
    expect(await outcome).toEqual(
      new Error('Voice preference publication unavailable'),
    );
    expect(await voiceSettingsStore.loadCommittedVoicePair()).toEqual(expected);
    expect(await owner.reviewState(false)).toMatchObject({ kind: 'revoked' });
    expect(alerts).not.toHaveBeenCalled();
  } finally {
    alerts.mockRestore();
    random.mockRestore();
    db.close();
  }
});
