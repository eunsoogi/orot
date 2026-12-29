import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Button, View } from 'react-native';
import { agreeOnDisclosureSheet } from '../../agent/execution/testSupport/consentSheet';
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
import { LiveToolsStatus } from '../LiveToolsStatus';
import { voicePairCovered } from '../voicePairConsentPart';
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

export function Route({ backend }: { backend: LiveResponsesBackend }) {
  const save = useOpenAiVoicePairSave({
    active: true,
    pair: {
      speechModel: liveVoiceModelId,
      backendModel: backend,
      accountRevision: 1,
    },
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
      <LiveToolsStatus revision={1} />
      {save.disclosureSheet}
    </View>
  );
}

export async function saveAndAgree() {
  await fireEvent.press(screen.getByText('Save fixture'));
  await agreeOnDisclosureSheet();
  await waitFor(() => {
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
  });
}

export async function mountSaved(backend: LiveResponsesBackend) {
  const view = await render(<Route backend={backend} />);
  await saveAndAgree();
  await waitFor(async () =>
    expect((await loadLiveResponsesSettings()).kind).toBe('active'),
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

/** The settings say nothing about a missing consent and offer no button of its own. */
export async function expectNoConsentNotice() {
  await act(async () => undefined);
  expect(screen.queryByTestId('live-tools-status')).toBeNull();
  expect(screen.queryByText(/동의/)).toBeNull();
}

export const covered = (backend: LiveResponsesBackend) =>
  voicePairCovered(backend, new AbortController().signal);
