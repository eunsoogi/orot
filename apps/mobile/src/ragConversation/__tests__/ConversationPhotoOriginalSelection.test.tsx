import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState, NativeModules } from 'react-native';
import type { ChatGPTPlanNativeEvent } from '@orot/provider-openai';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { bindNativePhotoStart } from '../../providers/openaiNativeEvent';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';

jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../conversationExecutionNative');

const ids = [1, 2, 3].map(
  value => '12345678-1111-4111-a111-00000000000' + value,
);
const realPorts = jest.requireActual<
  typeof import('../conversationDirectPhotoPorts')
>('../conversationDirectPhotoPorts').conversationDirectPhotoPorts;

test('the stock composer sends only the remaining ordered opaque photo tokens as a separate local bridge argument', async () => {
  const motion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  const phase = AppState.currentState;
  const oldPicker = NativeModules.MedicalDocumentImportModule;
  AppState.currentState = 'active';
  NativeModules.MedicalDocumentImportModule = {
    pickConversationImage: jest.fn(async () => ({
      jpegBase64s: [
        syntheticDirectJPEG,
        syntheticDirectJPEG,
        syntheticDirectJPEG,
      ],
      localOriginalSelections: ids,
    })),
  };
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => true,
    isActive: async () => true,
    protectedDataAvailable: async () => true,
    end: () => {},
    subscribe: () => () => {},
  });
  let events: ((event: ChatGPTPlanNativeEvent) => void) | undefined;
  const ordinary = jest.fn();
  const selected = jest.fn((_: unknown, requestId: string) => {
    events?.({ requestId, type: 'text_delta', text: 'Synthetic result' });
    events?.({ requestId, type: 'completed', text: 'Synthetic result' });
  });
  const fixture = await directPhotoComposerFixture({
    externalBridge: {
      ...bindNativePhotoStart({
        startPhotoResponse: ordinary,
        startPhotoResponseWithOriginalSelection: selected,
      }),
      listModels: async () => [],
      startResponse: jest.fn(),
      cancelResponse: jest.fn(),
      subscribe(receive) {
        events = receive;
        return () => {
          events = undefined;
        };
      },
    },
  });
  jest.mocked(ports.pick).mockImplementation(realPorts.pick);
  try {
    const view = await render(fixture.view);
    await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
    const remove = screen.getAllByRole('button', { name: /첨부 사진 제거/ });
    expect(remove).toHaveLength(3);
    await fireEvent.press(remove[1]!);
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await waitFor(() => expect(selected).toHaveBeenCalledTimes(1));
    const requestId = selected.mock.calls[0]?.[1];
    expect(requestId).toMatch(/^photo-reply:[0-9a-f]{32}$/);
    expect(selected).toHaveBeenCalledWith(
      {
        model: 'gpt-6.2-sol',
        directPhoto: {
          text: '',
          jpegBase64s: [syntheticDirectJPEG, syntheticDirectJPEG],
        },
      },
      requestId,
      'synthetic-owner',
      [ids[0], ids[2]],
    );
    expect(ordinary).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByText('Synthetic result')).toBeVisible(),
    );
    const read = fixture.createOptions().readSavedHistoryDisplay!;
    const saved = await read('selected', 0, new AbortController().signal);
    expect(saved.rows).toEqual([
      expect.objectContaining({ id: requestId, answer: 'Synthetic result' }),
    ]);
    expect(JSON.stringify(saved.rows)).not.toContain(ids[0]);
    await view.unmount();
  } finally {
    await act(() => fixture.close());
    AppState.currentState = phase;
    motion.mockRestore();
    NativeModules.MedicalDocumentImportModule = oldPicker;
  }
});

test('legacy iOS bridge keeps sending the same envelope without picker tokens or a fallback request', async () => {
  const startPhotoResponse = jest.fn();
  const bridge = bindNativePhotoStart({ startPhotoResponse });
  const envelope = {
    model: 'gpt-6.2-sol',
    directPhoto: { text: '', jpegBase64: syntheticDirectJPEG },
  };
  await bridge.startPhotoResponse?.(
    'photo-reply:' + 'a'.repeat(32),
    'account',
    envelope,
    [ids[0]!],
  );
  expect(startPhotoResponse.mock.calls).toEqual([
    [envelope, 'photo-reply:' + 'a'.repeat(32), 'account'],
  ]);
});
