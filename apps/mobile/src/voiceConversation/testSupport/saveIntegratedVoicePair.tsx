import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Button } from 'react-native';
import { getGenericPassword } from 'react-native-keychain';
import type { createLiveConversationToolsSettingsFixture } from '../../voiceSettings/testSupport/liveConversationToolsSettingsFixture';
import type { fixture as liveProtectedFixture } from './liveResponsesProtectedFixture';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { initialPreferences } from '../../voiceSettings/liveVoicePreferences';
import { useOpenAiVoicePairSave } from '../../voiceSettings/useOpenAiVoicePairSave';

/** Publish synthetic Settings receipts through the same disclosure used by the app. */
const pair = {
  speechModel: liveVoiceModelId,
  backendModel: 'gpt-6-sol',
  accountRevision: 1,
} as const;

function SaveVoicePair({
  commonTools,
  onSaved,
}: {
  commonTools?: true;
  onSaved: () => void;
}) {
  const save = useOpenAiVoicePairSave({
    active: true,
    pair,
    commonTools,
    preferences: initialPreferences,
    onSaved,
    onUnavailable: () => {
      throw new Error('Voice pair publication unavailable');
    },
  });
  return (
    <>
      <Button
        title="Save voice settings"
        onPress={() => {
          save.save();
        }}
      />
      {save.disclosureSheet}
    </>
  );
}

export async function saveIntegratedVoicePair(commonTools: boolean) {
  const saved = jest.fn();
  const view = await render(
    <SaveVoicePair
      commonTools={commonTools ? true : undefined}
      onSaved={saved}
    />,
  );
  try {
    await fireEvent.press(screen.getByText('Save voice settings'));
    await fireEvent.press(
      await screen.findByTestId('inference-disclosure-allow'),
    );
    if (!commonTools) {
      await waitFor(() =>
        expect(
          screen.getByTestId('inference-disclosure-recipient'),
        ).toHaveTextContent(/OpenAI Responses/),
      );
      await fireEvent.press(screen.getByTestId('inference-disclosure-allow'));
    }
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  } finally {
    await view.unmount();
  }
}

type Settings = ReturnType<typeof createLiveConversationToolsSettingsFixture>;
type SettingsGrant = NonNullable<
  Awaited<ReturnType<Settings['store']['read']>>
>;
type ReadEvidence = Awaited<ReturnType<typeof liveProtectedFixture>>['read'];

/** Keep the selected call and saved grant current while the device witness
 * changes model between the protected local read and the outbound reproof. */
export function replaceIntegratedVoiceModelAfterRead(
  settings: Settings,
  readEvidence: ReadEvidence,
  marker: string,
  grant: SettingsGrant,
) {
  const row = settings.keychain.get(marker);
  const read = readEvidence.getMockImplementation();
  if (!row || !read) throw new Error('Expected the admitted tool scope');
  const value = JSON.parse(row.password) as Record<string, unknown>;
  expect(value.backendModel).toBe(grant.identity.modelId);
  readEvidence.mockImplementationOnce(async (...args) => {
    const result = await read(...args);
    settings.keychain.set(marker, {
      ...row,
      password: JSON.stringify({ ...value, backendModel: 'gpt-6-luna' }),
    });
    jest.mocked(getGenericPassword).mockClear();
    return result;
  });
  return async () => {
    expect(settings.keychain.get(marker)?.password).toContain('gpt-6-luna');
    expect(await settings.store.read('voice-responses', 'model')).toEqual(
      grant,
    );
  };
}
