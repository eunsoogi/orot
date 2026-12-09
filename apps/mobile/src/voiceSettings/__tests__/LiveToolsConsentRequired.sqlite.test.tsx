import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Button, Text, View } from 'react-native';
import { t } from '../../i18n';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { useOpenAiVoicePairSave } from '../useOpenAiVoicePairSave';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { initialPreferences } from '../liveVoicePreferences';
import type { OpenAiVoicePair } from '../reviewOpenAiVoicePair';
import { LiveToolsConsentStatus } from '../LiveToolsConsentStatus';
import { createLiveConversationToolsSettingsFixture } from '../testSupport/liveConversationToolsSettingsFixture';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));
jest.mock('../voiceSettingsStore', () => ({
  voiceSettingsStore: {
    accountRevisionMatches: jest.fn(),
    liveCredentials: jest.fn(),
    loadCommittedVoicePair: jest.fn(),
    stageVoicePair: jest.fn(),
    activateVoicePair: jest.fn(),
    captureVoicePairPublication: jest.fn(),
  },
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' },
  getGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));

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
    await fireEvent.press(
      await screen.findByTestId('inference-disclosure-cancel'),
    );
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
      hasGrant: true,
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
    expect(screen.getByTestId('live-tools-disable')).toBeVisible();
  } finally {
    f.db.close();
  }
});

test('turning tools off confirms, revokes, announces and keeps the pair', async () => {
  const f = createLiveConversationToolsSettingsFixture();
  const alert = jest.spyOn(Alert, 'alert');
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const review = jest.fn();
  try {
    await render(<Route commonTools />);
    await saveThrough(1);
    await render(
      <LiveToolsConsentStatus
        revision={1}
        reviewDisabled={false}
        onReview={review}
      />,
    );
    await fireEvent.press(await screen.findByTestId('live-tools-disable'));
    expect(screen.queryByTestId('live-tools-consent-required')).toBeNull();
    const [title, , buttons] = alert.mock.calls[0]!;
    expect(title).toBe(t('modelSettings.liveResponsesDisableConfirmTitle'));
    await buttons!.find(button => button.style !== 'cancel')!.onPress!();
    expect(
      await screen.findByTestId('live-tools-consent-required'),
    ).toBeVisible();
    expect(screen.queryByTestId('live-tools-disable')).toBeNull();
    await fireEvent.press(screen.getByTestId('live-tools-review'));
    expect(review).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls).toEqual([
      [t('modelSettings.liveResponsesDisabled')],
    ]);
    await expect(
      loadLiveResponsesSettings(undefined, 'settings-presentation'),
    ).resolves.toMatchObject({ kind: 'consent-required', hasGrant: false });
    expect(await f.store.read('voice')).not.toBeNull();
  } finally {
    alert.mockRestore();
    announce.mockRestore();
    f.db.close();
  }
});
