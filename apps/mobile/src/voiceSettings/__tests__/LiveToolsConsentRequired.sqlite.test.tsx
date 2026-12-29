import '../../../test-support/mocks/safeArea';
import '../testSupport/mockLiveToolConsent';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Button, Text, View } from 'react-native';
import { assertPendingReviewStatus } from '../testSupport/liveConsentStatusAssertions';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { useOpenAiVoicePairSave } from '../useOpenAiVoicePairSave';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { removeTransferConsents } from '../../storage/removeTransferConsents';
import { initialPreferences } from '../liveVoicePreferences';
import type { OpenAiVoicePair } from '../reviewOpenAiVoicePair';
import { LiveToolsConsentStatus } from '../LiveToolsConsentStatus';
import { createLiveConversationToolsSettingsFixture } from '../testSupport/liveConversationToolsSettingsFixture';
import { openDisclosureRows } from '../../agent/execution/testSupport/openDisclosureRows';

const pair: OpenAiVoicePair = {
  speechModel: liveVoiceModelId,
  backendModel: 'gpt-6-sol',
  accountRevision: 1,
};
function Route({ commonTools }: { commonTools?: true }) {
  const save = useOpenAiVoicePairSave({
    active: true,
    pair,
    commonTools,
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
async function saveThrough(allows: number) {
  await fireEvent.press(screen.getByText('Save fixture'));
  for (let step = 0; step < allows; step += 1)
    await fireEvent.press(
      await screen.findByTestId('inference-disclosure-allow'),
    );
  await waitFor(() =>
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull(),
  );
}

test('a declined review keeps voice settings and says nothing was saved', async () => {
  const f = createLiveConversationToolsSettingsFixture();
  try {
    await render(<Route commonTools />);
    await fireEvent.press(screen.getByText('Save fixture'));
    const cancel = await screen.findByTestId('inference-disclosure-cancel');
    await openDisclosureRows();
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
    await render(<Route />);
    await saveThrough(2);
    await expect(
      loadLiveResponsesSettings(undefined, 'settings-presentation'),
    ).resolves.toMatchObject({
      kind: 'consent-required',
      backendModel: 'gpt-6-sol',
      savedPreferences: initialPreferences,
    });
    await render(
      <LiveToolsConsentStatus
        revision={1}
        reviewDisabled={false}
        onReview={() => {}}
      />,
    );
    expect(await screen.findByTestId('live-tools-consent-required')).toHaveProp(
      'accessibilityLabel',
      '음성 대화 도구 동의 필요. 음성 대화는 지금처럼 쓸 수 있어요. 통화 중 기록을 찾으려면 보내는 정보를 확인하고 동의해 주세요.',
    );
    expect(screen.getByTestId('live-tools-review')).toBeVisible();
    expect(screen.queryByTestId('live-tools-disable')).toBeNull();
  } finally {
    f.db.close();
  }
});

test('a previous tool revocation survives remount and keeps the authorized audio pair', async () => {
  const f = createLiveConversationToolsSettingsFixture();
  const review = jest.fn();
  try {
    await render(<Route commonTools />);
    await saveThrough(1);
    expect((await loadLiveResponsesSettings()).kind).toBe('active');
    const status = (
      <LiveToolsConsentStatus
        revision={1}
        reviewDisabled={false}
        onReview={review}
      />
    );
    const open = await render(status);
    await waitFor(() =>
      expect(
        screen.queryByTestId('live-tools-consent-status-placeholder', {
          includeHiddenElements: true,
        }),
      ).toBeNull(),
    );
    expect(screen.queryByTestId('live-tools-disable')).toBeNull();
    await open.unmount();
    // The removed button wrote this exact generic authority state. No migration
    // may convert it back into an active tools grant.
    await f.responses.revoke();
    await render(status);
    expect(
      await screen.findByTestId('live-tools-consent-required'),
    ).toBeVisible();
    expect(screen.queryByTestId('live-tools-disable')).toBeNull();
    await fireEvent.press(screen.getByTestId('live-tools-review'));
    expect(review).toHaveBeenCalledTimes(1);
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

test('after a restore removed the call consents, the review gives them again', async () => {
  const f = createLiveConversationToolsSettingsFixture();
  const loaded = () =>
    loadLiveResponsesSettings(undefined, 'settings-presentation');
  try {
    await render(<Route commonTools />);
    await saveThrough(1);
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
    await saveThrough(1);
    expect((await loaded()).kind).toBe('active');
    expect(await f.store.read('voice')).not.toBeNull();
  } finally {
    f.db.close();
  }
});

test(
  'reserves a hidden status slot while the exact settings read is pending',
  assertPendingReviewStatus,
);
