import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Button, View } from 'react-native';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import {
  createConsentAuthority,
  type ConsentAuthorityState,
} from '../../agent/execution/consentAuthority';
import { settingsConsentSlots } from '../../storage/settingsConsentStorage';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { inferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../storage/unifiedConsentChoices';
import { mealMenuAutoAnalysisStore } from '../../diet/mealMenuAutoAnalysisSetting';
import { initialPreferences } from '../liveVoicePreferences';
import { LiveToolsConsentStatus } from '../LiveToolsConsentStatus';
import { useOpenAiVoicePairSave } from '../useOpenAiVoicePairSave';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { createLiveConversationToolsSettingsFixture } from './liveConversationToolsSettingsFixture';
import type { LiveResponsesBackend } from '../liveResponsesSettingsIdentity';

export function createVoicePresentationFixture() {
  const fixture = createLiveConversationToolsSettingsFixture();
  const choices = createUnifiedConsentChoicesStore(fixture.db.database);
  jest
    .spyOn(unifiedConsentChoicesStore, 'read')
    .mockImplementation(choices.read);
  jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockImplementation(choices.choose);
  return { ...fixture, choices };
}

export const audioLabel = '음성 대화 동의 필요';
export const audioBody =
  '이 음성 모델로 대화하려면 보내는 정보를 확인하고 다시 동의해 주세요.';
export const toolLabel = '음성 대화 도구 동의 필요';
export const toolBody =
  '음성 대화는 지금처럼 쓸 수 있어요.\n통화 중 기록을 찾으려면 보내는 정보를 확인하고 동의해 주세요.';

export function Route({
  backend,
  showStatus = true,
}: {
  backend: LiveResponsesBackend;
  showStatus?: boolean;
}) {
  const save = useOpenAiVoicePairSave({
    active: true,
    pair: {
      speechModel: liveVoiceModelId,
      backendModel: backend,
      accountRevision: 1,
    },
    commonTools: true,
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
      {showStatus ? (
        <LiveToolsConsentStatus
          revision={1}
          reviewDisabled={save.busy}
          onReview={save.save}
        />
      ) : null}
      {save.disclosureSheet}
    </View>
  );
}

export async function allow() {
  const button = await screen.findByTestId('inference-disclosure-allow');
  await waitFor(() => {
    expect(
      screen.queryByTestId('inference-disclosure-overseas-transfer-checkbox') ||
        button.props.accessibilityState?.disabled === false,
    ).toBeTruthy();
  });
  const checkbox = screen.queryByTestId(
    'inference-disclosure-overseas-transfer-checkbox',
  );
  if (checkbox && !checkbox.props.accessibilityState?.checked)
    await fireEvent.press(checkbox);
  await fireEvent.press(button);
  await waitFor(() => {
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
  });
}

export async function mountSaved(backend: LiveResponsesBackend) {
  const view = await render(<Route backend={backend} showStatus={false} />);
  await fireEvent.press(screen.getByText('Save fixture'));
  await allow();
  await waitFor(async () =>
    expect((await loadLiveResponsesSettings()).kind).toBe('active'),
  );
  await view.rerender(<Route backend={backend} />);
  await waitFor(() =>
    expect(
      screen.queryByTestId('live-tools-consent-status-placeholder', {
        includeHiddenElements: true,
      }),
    ).toBeNull(),
  );
  return view;
}

export function mockOtherResetOwners() {
  const lookup = jest.mocked(settingsConsentAuthority).getMockImplementation()!;
  const owners = new Map(
    settingsConsentSlots
      .filter(slot => slot !== 'voice' && slot !== 'voice-responses')
      .map((slot, index) => {
        let state: ConsentAuthorityState | null = null;
        return [
          slot,
          createConsentAuthority(
            {
              read: async () => state,
              write: async value => {
                state = value;
              },
            },
            () => (500 + index).toString(16).padStart(64, '0'),
          ),
        ] as const;
      }),
  );
  jest
    .mocked(settingsConsentAuthority)
    .mockImplementation(slot => owners.get(slot as never) ?? lookup(slot));
  jest.spyOn(inferenceConsentReceipts, 'clear').mockResolvedValue(undefined);
  jest.spyOn(mealMenuAutoAnalysisStore, 'write').mockResolvedValue(undefined);
  return jest.mocked(unifiedConsentChoicesStore.choose);
}

export async function expectAudioNotice() {
  expect(await screen.findByText(audioLabel)).toBeVisible();
  expect(screen.getByText(audioBody)).toBeVisible();
  expect(screen.getByTestId('live-tools-consent-required')).toHaveProp(
    'accessibilityLabel',
    `${audioLabel}. ${audioBody}`,
  );
  expect(screen.queryByText(toolBody)).toBeNull();
}
