import '../../../test-support/mocks/safeArea';
import '../testSupport/mockLiveToolConsent';
import { render, waitFor } from '@testing-library/react-native';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { removeTransferConsents } from '../../storage/removeTransferConsents';
import { readSettingsVoicePairSelection } from '../../storage/settingsVoicePairSelection';
import { createVoicePairSettingsAdapter } from '../createVoicePairSettingsAdapter';
import type { StoredVoiceSettings } from '../voiceSettingsTypes';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { voiceSettingsStore } from '../voiceSettingsStore';
import {
  Route,
  mountSaved,
  covered,
  saveAndAgree,
  expectNoConsentNotice,
  createVoicePresentationFixture,
} from '../testSupport/liveVoiceConsentPresentationFixture';
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
afterEach(() => jest.restoreAllMocks());
test.each(['gpt-6-sol', 'gpt-6-luna'] as const)(
  'actual same-device restoration removes consents and the next save renews them for %s',
  async backend => {
    const fixture = createVoicePresentationFixture();
    try {
      const view = await mountSaved(backend);
      await view.unmount();
      const pair = await voiceSettingsStore.loadCommittedVoicePair();
      await fixture.db.database.transaction(async tx => {
        expect(await removeTransferConsents(tx)).toBe(true);
      });
      expect(await settingsConsentAuthority('voice').current()).not.toBeNull();
      expect(await fixture.responses.current()).not.toBeNull();
      expect(await fixture.store.read('voice')).toBeNull();
      expect(await fixture.store.read('voice-responses')).toBeNull();
      expect((await fixture.choices.read()).overseasTransfer).toBe(false);
      expect(await voiceSettingsStore.loadCommittedVoicePair()).toEqual(pair);
      expect(
        (await loadLiveResponsesSettings(undefined, 'settings-presentation'))
          .kind,
      ).toBe('consent-required');
      const restored = await render(<Route backend={backend} />);
      await expectNoConsentNotice();
      await saveAndAgree();
      await waitFor(async () => expect(await covered(backend)).toBe(true));
      expect(await fixture.store.read('voice')).not.toBeNull();
      expect(await fixture.store.read('voice-responses')).not.toBeNull();
      expect((await fixture.choices.read()).overseasTransfer).toBe(true);
      expect((await loadLiveResponsesSettings()).kind).toBe('active');
      await restored.unmount();
    } finally {
      fixture.db.close();
    }
  },
);
test('other-device restored SQL alone cannot reconstruct a previous credential or pair', async () => {
  const fixture = createVoicePresentationFixture();
  try {
    const view = await mountSaved('gpt-6-sol');
    await view.unmount();
    await fixture.db.database.transaction(async tx => {
      expect(await removeTransferConsents(tx)).toBe(true);
    });
    const row = await readSettingsVoicePairSelection(fixture.db.database);
    expect(row).not.toBeNull();
    const record: StoredVoiceSettings = {
      mode: 'local',
      model: 'apple-system-speech',
      apiKey: '',
    };
    const reader = createVoicePairSettingsAdapter({
      read: async () => record,
      write: async () => {},
      enqueue: job => job(),
      settle: async () => {},
      readSelection: () => readSettingsVoicePairSelection(fixture.db.database),
      currentRevision: () => 0,
      beginMutation: () => () => {},
    });
    expect(await reader.loadCommittedVoicePair()).toBeNull();
    expect(await reader.readDisplayed()).toMatchObject({
      mode: 'local',
      model: 'apple-system-speech',
      pairAwaitingActivation: false,
    });
  } finally {
    fixture.db.close();
  }
});
