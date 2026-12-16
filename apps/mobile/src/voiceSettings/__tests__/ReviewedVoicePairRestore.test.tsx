import { act, renderHook, waitFor } from '@testing-library/react-native';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { selectOpenAiVoicePair } from '../reviewOpenAiVoicePair';
import { usePreviouslyReviewedVoicePair } from '../usePreviouslyReviewedVoicePair';
import { voiceSettingsStore } from '../voiceSettingsStore';

jest.mock('../liveResponsesSettings', () => ({
  loadLiveResponsesSettings: jest.fn(),
}));
jest.mock('../voiceSettingsStore', () => ({
  voiceSettingsStore: { accountRevisionMatches: jest.fn() },
}));

const fixtures = {
  revision: 3,
  eligible: true,
  hasSpeechDraft: false,
  freshToolModels: ['gpt-6-luna'] as const,
};

function restoreOldPair(current: () => boolean = () => true) {
  jest.mocked(voiceSettingsStore.accountRevisionMatches).mockReturnValue(true);
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
    kind: 'active',
    credentialEpoch: 'synthetic-account',
    nativeGrant: {
      backendModel: 'gpt-6-sol',
      grantID: 'synthetic',
      generation: 'synthetic',
    },
    current,
    subscribe: () => () => {},
  });
}

it.each([false, true])(
  'enables an eligible replacement tool without reselecting proven speech (tool draft %p)',
  async hasToolDraft => {
    restoreOldPair();
    const restored = jest.fn();
    await renderHook(() =>
      usePreviouslyReviewedVoicePair({
        ...fixtures,
        hasToolDraft,
        restore: restored,
      }),
    );
    await waitFor(() =>
      expect(restored).toHaveBeenCalledWith(
        fixtures.revision,
        expect.anything(),
        {
          speech: true,
          tool: false,
        },
      ),
    );
    const draft = (backendModel?: string) =>
      selectOpenAiVoicePair({
        revision: fixtures.revision,
        fresh: true,
        speechIds: ['gpt-live-1.1'],
        speechModel: restored.mock.lastCall?.[2]?.speech
          ? 'gpt-live-1.1'
          : undefined,
        toolIds: fixtures.freshToolModels,
        backendModel,
      });
    expect(draft()).toBeUndefined();
    expect(draft('gpt-6-sol')).toBeUndefined();
    expect(draft('gpt-6-luna')).toEqual({
      speechModel: 'gpt-live-1.1',
      backendModel: 'gpt-6-luna',
      accountRevision: 3,
    });
  },
);

it('never restores either field from a retired owner', async () => {
  restoreOldPair(() => false);
  const restored = jest.fn();
  await renderHook(() =>
    usePreviouslyReviewedVoicePair({
      ...fixtures,
      hasToolDraft: false,
      restore: restored,
    }),
  );
  await act(async () => {});
  expect(restored).not.toHaveBeenCalled();
});
