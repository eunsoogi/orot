import {
  agreeOnDisclosureSheet,
  openDisclosureFullText,
} from '../../agent/execution/testSupport/consentSheet';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockLiveToolConsent';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Button, Text, View } from 'react-native';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { useOpenAiVoicePairSave } from '../useOpenAiVoicePairSave';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { removeTransferConsents } from '../../storage/removeTransferConsents';
import { initialPreferences } from '../liveVoicePreferences';
import type { OpenAiVoicePair } from '../reviewOpenAiVoicePair';
import { LiveToolsStatus } from '../LiveToolsStatus';
import { saveEarlierVoicePair } from '../testSupport/saveEarlierVoicePair';
import { createLiveConversationToolsSettingsFixture } from '../testSupport/liveConversationToolsSettingsFixture';

const pair: OpenAiVoicePair = {
  speechModel: liveVoiceModelId,
  backendModel: 'gpt-6-sol',
  accountRevision: 1,
};
function Route() {
  const save = useOpenAiVoicePairSave({
    active: true,
    pair,
    preferences: initialPreferences,
    onSaved: () => {},
    onUnavailable: () => {
      throw new Error('Pair publication missing');
    },
  });
  return (
    <View>
      <Button
        title="Save fixture"
        onPress={() => {
          save.save();
        }}
      />
      {save.declined ? <Text>{'declined'}</Text> : null}
      {save.disclosureSheet}
    </View>
  );
}
async function saveOnce() {
  await fireEvent.press(screen.getByText('Save fixture'));
  await agreeOnDisclosureSheet();
  await waitFor(() =>
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull(),
  );
}

test('a declined review keeps voice settings and says nothing was saved', async () => {
  const f = createLiveConversationToolsSettingsFixture();
  try {
    await render(<Route />);
    await fireEvent.press(screen.getByText('Save fixture'));
    const cancel = await screen.findByTestId('inference-disclosure-cancel');
    await openDisclosureFullText();
    // Audio, then the three tools paragraphs; no empty paragraph between.
    const paragraphs = screen.getAllByTestId('inference-disclosure-paragraph');
    expect(paragraphs.map(p => p.props.children !== '')).toEqual([
      true,
      true,
      true,
      true,
    ]);
    await fireEvent.press(cancel);
    expect(await screen.findByText('declined')).toBeVisible();
    expect(await f.store.read('voice-responses')).toBeNull();
  } finally {
    f.db.close();
  }
});

test('an older grant is shown as consent-required, never as active tools', async () => {
  const f = createLiveConversationToolsSettingsFixture();
  try {
    await saveEarlierVoicePair(pair);
    await expect(
      loadLiveResponsesSettings(undefined, 'settings-presentation'),
    ).resolves.toMatchObject({
      kind: 'consent-required',
      backendModel: 'gpt-6-sol',
      savedPreferences: initialPreferences,
    });
    await render(<LiveToolsStatus revision={1} />);
    await act(async () => undefined);
    expect(screen.toJSON()).toBeNull();
  } finally {
    f.db.close();
  }
});

test('a previous tool revocation stays and keeps the authorized audio pair', async () => {
  const f = createLiveConversationToolsSettingsFixture();
  try {
    await render(<Route />);
    await saveOnce();
    expect((await loadLiveResponsesSettings()).kind).toBe('active');
    // The removed button wrote this exact generic authority state. No migration
    // may convert it back into an active tools grant.
    await f.responses.revoke();
    await expect(loadLiveResponsesSettings()).resolves.toMatchObject({
      kind: 'consent-required',
    });
    expect(
      await loadLiveResponsesSettings(undefined, 'settings-presentation'),
    ).not.toHaveProperty('preferenceGrantGeneration');
    expect(await f.responses.current()).toBeNull();
    expect(await f.responses.reviewState(false)).toMatchObject({
      kind: 'revoked',
    });
    expect(
      await loadLiveResponsesSettings(undefined, 'tool-reproof'),
    ).not.toHaveProperty('nativeGrant');
    expect(await f.store.read('voice')).not.toBeNull();
  } finally {
    f.db.close();
  }
});

test('after a restore removed the call consents, the next save gives them again', async () => {
  const f = createLiveConversationToolsSettingsFixture();
  const loaded = () =>
    loadLiveResponsesSettings(undefined, 'settings-presentation');
  try {
    await render(<Route />);
    await saveOnce();
    // The Keychain marks of this iPhone stay active; only the rows are gone.
    await f.db.database.transaction(async tx => {
      await removeTransferConsents(tx);
    });
    expect(await f.responses.current()).not.toBeNull();
    expect(await f.store.read('voice')).toBeNull();
    await expect(loaded()).resolves.toMatchObject({
      kind: 'consent-required',
      backendModel: 'gpt-6-sol',
      savedPreferences: initialPreferences,
    });
    await saveOnce();
    expect((await loaded()).kind).toBe('active');
    expect(await f.store.read('voice')).not.toBeNull();
  } finally {
    f.db.close();
  }
});
