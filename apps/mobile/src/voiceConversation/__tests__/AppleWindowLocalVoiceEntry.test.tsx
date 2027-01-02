import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { LocalConversationVoiceEntry } from '../LocalConversationVoiceEntry';
import type { ConversationSessions } from '../../ragConversation/conversationSessionTypes';
import { appleFoundationModelsProvider } from '../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { t } from '../../i18n';

jest.mock(
  '../../storage/deviceKeychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../VoiceCallIdentity', () => ({
  VoiceCallIdentity: () => null,
}));
const mockNative = {
  start: jest.fn(),
  finishCapture: jest.fn(),
  speak: jest.fn(async () => {}),
  stop: jest.fn(async () => {}),
  onListening: jest.fn(() => () => {}),
  onInterrupted: jest.fn(() => () => {}),
};
jest.mock('../nativeVoiceConversation', () => ({
  nativeVoiceConversation: () => mockNative,
}));

test('local voice Start rejects the actual saved unsized model before native capture or prompt dispatch', async () => {
  const prior = AppState.currentState;
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  const provider = appleFoundationModelsProvider;
  await providerSelectionStore.save({
    providerId: provider.id,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  });
  const available = jest.spyOn(provider, 'getAvailability').mockResolvedValue({
    status: 'available',
  });
  const generate = jest
    .spyOn(provider, 'generate')
    .mockRejectedValue(Error('Unexpected request'));
  const stream = jest
    .spyOn(provider, 'stream')
    .mockImplementation(async function* () {
      throw Error('Unexpected stream');
    });
  const resolve = jest.fn(() => resolveSelectedAiProvider());
  const sendOwnedPrompt = jest.fn();
  const onSend = jest.fn();
  const onStatusChange = jest.fn();
  const store = {
    getSnapshot: () => ({
      activeId: 1,
      sessions: [{ id: 1, draft: 'Synthetic draft', messages: [] }],
    }),
    photoDrafts: { get: () => ({ status: 'empty' }) },
    sendOwnedPrompt,
  } as unknown as ConversationSessions;
  const view = await render(
    <LocalConversationVoiceEntry
      store={store}
      sessionId={1}
      busy={false}
      photoPending={false}
      selectionRevision={0}
      resolveSelectedAi={resolve}
      onSend={onSend}
      onStatusChange={onStatusChange}
    />,
  );
  try {
    await fireEvent.press(
      screen.getByRole('button', { name: t('ragConversation.voice.start') }),
    );
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(onStatusChange).toHaveBeenCalledWith(
        t('ragConversation.voice.error'),
      ),
    );
    expect(available).toHaveBeenCalled();
    expect(mockNative.start).not.toHaveBeenCalled();
    expect(sendOwnedPrompt).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
    expect(store.getSnapshot().sessions[0]?.draft).toBe('Synthetic draft');
  } finally {
    await view.unmount();
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      value: prior,
    });
    jest.restoreAllMocks();
  }
});
