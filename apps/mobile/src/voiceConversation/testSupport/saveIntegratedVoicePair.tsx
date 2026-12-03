import {
  act,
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
import { createVoiceSettingsStore } from '../../voiceSettings/createVoiceSettingsStore';
import {
  apiCredentialMutation,
  beginVoiceSettingsMutation,
} from '../../voiceSettings/voiceConsentIdentity';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import type { LiveCommonRegistration } from '../nativeLiveCommonConversation';
import {
  emitFakeLiveCommonBatch,
  type fakeLiveCommonNative,
} from './fakeLiveCommonNative';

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
function replaceIntegratedVoiceModelAfterRead(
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

/** Change only the chosen authority input after the protected read. Account
 * replacement uses the production credential writer with a synthetic Keychain. */
export function prepareIntegratedReadReplacement(
  mode: string,
  input: {
    settings: Settings;
    read: ReadEvidence;
    marker: string;
    grant: SettingsGrant;
    native: ReturnType<typeof fakeLiveCommonNative>;
    callId: string;
    registration: LiveCommonRegistration;
  },
) {
  const { settings, read, marker, grant, native, callId, registration } = input;
  if (mode === 'model-replaced-after-read') {
    const verify = replaceIntegratedVoiceModelAfterRead(
      settings,
      read,
      marker,
      grant,
    );
    return async () => {
      await waitFor(() =>
        expect(getGenericPassword).toHaveBeenCalledWith(
          expect.objectContaining({ service: marker }),
        ),
      );
      expect(read).toHaveBeenCalled();
      await verify();
    };
  }
  if (mode !== 'account-replaced-after-read') return undefined;

  const originalMarker = settings.keychain.get(marker)?.password;
  const readEvidence = read.getMockImplementation();
  if (!originalMarker || !readEvidence)
    throw new Error('Expected the admitted tool scope');
  const service = 'synthetic-live-account';
  const originalEpoch = registration.credentialEpoch;
  const credentials = createVoiceSettingsStore({
    service,
    beginSettingsMutation: beginVoiceSettingsMutation,
    beginCredentialMutation: () => apiCredentialMutation.begin(),
  });
  settings.keychain.set(service, {
    username: 'voice-settings',
    password: JSON.stringify({
      mode: 'openai-api',
      model: liveVoiceModelId,
      apiKey: 'synthetic',
      credentialEpoch: originalEpoch,
    }),
  });
  jest
    .mocked(voiceSettingsStore.liveCredentials)
    .mockImplementation(credentials.liveCredentials);
  let replacementEpoch: string | undefined;
  read.mockImplementationOnce(async (...args) => {
    const result = await readEvidence(...args);
    await credentials.setAccountKey('synthetic-replacement');
    replacementEpoch = (await credentials.liveCredentials()).credentialEpoch;
    return result;
  });
  return async () => {
    await waitFor(() => expect(replacementEpoch).toBeDefined());
    expect(replacementEpoch).not.toBe(originalEpoch);
    expect(settings.keychain.get(marker)?.password).toBe(originalMarker);
    expect(await settings.store.read('voice-responses', 'model')).toEqual(
      grant,
    );
    const reads = read.mock.calls.length;
    await act(() =>
      emitFakeLiveCommonBatch(callId, registration, 'old-grant-retry'),
    );
    expect(read).toHaveBeenCalledTimes(reads);
    expect(native.openLiveCall).toHaveBeenCalledTimes(1);
    expect(native.closeLiveCall).not.toHaveBeenCalled();
  };
}
