import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  resolveSelectedAiProvider,
  type SelectedAiResolution,
} from '../../aiFeatures/integration/provider';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import {
  APPLE_FOUNDATION_MODEL_SELECTION_ID,
  createAppleSelectionOption,
} from '../../providers/selection/options';
import {
  APPLE_PCC_MODEL_ID,
  APPLE_PCC_PROVIDER_ID,
} from '../../providers/selection/privateCloudCompute';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import * as protection from '../../storage/nativeProtectedData';
import { useRecordingTitleEligibility } from '../useRecordingTitleEligibility';

jest.mock('../../aiFeatures/integration/provider', () => ({
  ...jest.requireActual('../../aiFeatures/integration/provider'),
  resolveSelectedAiProvider: jest.fn(),
}));

const readyRemote = (
  providerId: string,
  modelId: string,
): Extract<SelectedAiResolution, { status: 'ready' }> => {
  const base = createAppleSelectionOption('available');
  const provider = { ...base.provider, id: providerId };
  return {
    status: 'ready',
    selection: { providerId, modelId },
    option: {
      ...base,
      provider,
      modelId,
      privacyBoundary: 'selected-context-remote',
      recipient: providerId,
    },
    provider,
    modelId,
    recipient: providerId,
    remoteProcessing: true,
  };
};

const readyLocal = (
  isCurrent: () => boolean,
): Extract<SelectedAiResolution, { status: 'ready' }> => {
  const apple = createAppleSelectionOption('available');
  return {
    status: 'ready',
    selection: {
      providerId: APPLE_PROVIDER_ID,
      modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    },
    option: apple,
    provider: apple.provider,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    recipient: 'on-device',
    remoteProcessing: false,
    onDeviceSelectionWitness: { isCurrent, subscribe: () => () => {} },
  };
};

test('any ready selected conversation model exposes the title action without fallback', async () => {
  let revision = 0;
  let changed = () => {};
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const stop = jest
    .spyOn(providerSelectionStore, 'subscribeChanges')
    .mockImplementation(listener => {
      changed = listener;
      return () => {};
    });
  jest.spyOn(providerSelectionStore, 'liveWitness').mockImplementation(() => {
    const token = revision;
    return () => token === revision;
  });
  const resolve = jest.mocked(resolveSelectedAiProvider);
  resolve.mockReset().mockResolvedValue({ status: 'selection-required' });
  const owner = { isCurrent: () => true, subscribe: () => () => {} };
  try {
    const { result } = await renderHook(() =>
      useRecordingTitleEligibility('source-a', owner, true),
    );
    const triggerChange = () =>
      act(async () => {
        revision++;
        changed();
      });
    expect(result.current()).toBe(false);
    for (const [providerId, modelId] of [
      [APPLE_PCC_PROVIDER_ID, APPLE_PCC_MODEL_ID],
      ['openai', 'gpt-5.4-mini'],
      ['chatgpt-plan:synthetic', 'gpt-5.4'],
      ['anthropic-api', 'claude-sonnet-4-6'],
      ['gemini-api', 'gemini-2.5-flash'],
    ] as const) {
      resolve.mockResolvedValueOnce(readyRemote(providerId, modelId));
      await triggerChange();
      await waitFor(() => expect(result.current()).toBe(true));
    }
    resolve.mockResolvedValueOnce({ status: 'unavailable' });
    await triggerChange();
    expect(result.current()).toBe(false);
    let release!: (next: SelectedAiResolution) => void;
    resolve.mockImplementationOnce(() => new Promise(next => (release = next)));
    await triggerChange();
    resolve.mockResolvedValueOnce({ status: 'selection-required' });
    await triggerChange();
    await act(async () => release(readyRemote('openai', 'gpt-5.4-mini')));
    expect(result.current()).toBe(false);

    const token = revision + 1;
    resolve.mockResolvedValueOnce(readyLocal(() => revision === token));
    await triggerChange();
    await waitFor(() => expect(result.current()).toBe(true));
    resolve.mockResolvedValueOnce({ status: 'unavailable' });
    await triggerChange();
    expect(result.current()).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
  } finally {
    AppState.currentState = previous;
    jest.restoreAllMocks();
  }
});

test('credential mutations re-evaluate remote eligibility', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  let chatGPTListener = () => {};
  let apiKeyListener = () => {};
  jest.spyOn(providerSelectionStore, 'liveWitness').mockReturnValue(() => true);
  jest
    .spyOn(providerSelectionStore, 'subscribeChanges')
    .mockReturnValue(() => {});
  jest
    .spyOn(chatGPTCredentialMutation, 'subscribe')
    .mockImplementation(listener => {
      chatGPTListener = listener;
      return () => {};
    });
  const apiStore = apiKeyCredentialStore(apiKeyProviders[0]!);
  jest.spyOn(apiStore, 'subscribe').mockImplementation(listener => {
    apiKeyListener = listener;
    return () => {};
  });
  const resolve = jest.mocked(resolveSelectedAiProvider);
  resolve.mockReset().mockResolvedValue(readyRemote('anthropic-api', 'claude'));
  const owner = { isCurrent: () => true, subscribe: () => () => {} };
  try {
    const { result } = await renderHook(() =>
      useRecordingTitleEligibility('source-a', owner, true),
    );
    await waitFor(() => expect(result.current()).toBe(true));
    resolve.mockResolvedValueOnce({ status: 'unavailable' });
    await act(async () => apiKeyListener());
    expect(result.current()).toBe(false);
    resolve.mockResolvedValueOnce(
      readyRemote('chatgpt-plan:synthetic', 'gpt-5.4'),
    );
    await act(async () => chatGPTListener());
    await waitFor(() => expect(result.current()).toBe(true));
  } finally {
    AppState.currentState = previous;
    jest.restoreAllMocks();
  }
});

test('an ordinary app switch retains admitted title paint without rereading eligibility', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const move = installReportAppState();
  jest.spyOn(providerSelectionStore, 'liveWitness').mockReturnValue(() => true);
  const resolve = jest.mocked(resolveSelectedAiProvider);
  resolve.mockReset().mockResolvedValue(readyLocal(() => true));
  let loseProtection = () => {};
  let regainProtection = () => {};
  const subscribe = jest.fn(
    (onLoss: () => void, _fg?: boolean, onAvailable?: () => void) => {
      loseProtection = onLoss;
      regainProtection = onAvailable ?? (() => {});
      return () => {};
    },
  );
  jest.spyOn(protection, 'createNativeProtectedDataWitness').mockReturnValue({
    isForeground: () => AppState.currentState === 'active',
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss: subscribe,
  });
  const owner = { isCurrent: () => true, subscribe: () => () => {} };
  try {
    const { result, unmount } = await renderHook(() =>
      useRecordingTitleEligibility('source-a', owner, true),
    );
    expect(result.current()).toBe(true);
    await move('inactive');
    const inactive = result.current();
    await move('background');
    await move('active');
    expect({
      inactive,
      resumed: result.current(),
      resolveCalls: resolve.mock.calls.length,
    }).toEqual({ inactive: true, resumed: true, resolveCalls: 1 });
    await move('background');
    await act(async () => loseProtection());
    expect(result.current()).toBe(false);
    expect(resolve).toHaveBeenCalledTimes(1);
    await move('active');
    expect(result.current()).toBe(true);
    expect(resolve).toHaveBeenCalledTimes(2);
    await act(async () => loseProtection());
    expect(result.current()).toBe(false);
    expect(resolve).toHaveBeenCalledTimes(2);
    await act(async () => regainProtection());
    expect(result.current()).toBe(true);
    expect(resolve).toHaveBeenCalledTimes(3);
    await unmount();
  } finally {
    AppState.currentState = previous;
    jest.restoreAllMocks();
  }
});
