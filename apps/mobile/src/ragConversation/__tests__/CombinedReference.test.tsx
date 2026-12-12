import { fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationScreen } from '../ConversationScreen';
import { ReferencePickerEnabled } from '../ConversationReferenceActions';

const mockRecheck = jest.fn(async () => true);
const mockRemove = jest.fn();
const mockRow = { kind: 'visit_questions', savedAt: '2090-01-01T00:00:00Z' };
jest.mock('../generatedMaterialSelection', () => ({
  generatedMaterialSelection: async () => ({
    rows: [mockRow],
    remove: mockRemove,
    pick: async () => ({ preview: mockRow, recheck: mockRecheck }),
  }),
}));
jest.mock('../../routes/recentSourceStorage', () => ({
  loadRecentSourceStorage: async () => ({
    openLocalAgentMemoryDatabase: async () => ({}),
    isCurrentLocalAgentMemoryDatabase: () => true,
  }),
}));
jest.mock('../../routes/recentSourceReader', () => ({
  loadRecentSourceMaterial: async () => [
    {
      id: 'audio',
      key: 'audio',
      kind: 'audio_recording',
      title: 'Synthetic recording',
      createdAt: '2090-01-01T00:00:00Z',
    },
  ],
}));
jest.mock('../recordingTranscriptPin', () =>
  require('../testSupport/recordingPinFixture'),
);
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
  }),
}));
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { act } from '@testing-library/react-native';
jest.mock('../useConversationDirectPhoto', () => ({
  useConversationDirectPhoto: () => ({
    available: true,
    state: {},
    pick: jest.fn(),
  }),
}));
jest.mock('../../voiceConversation/ConversationVoiceEntry', () => ({
  ConversationVoiceEntry: () => null,
}));
async function openSource(name: string) {
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = screen.getByTestId('conversation-attachment-sheet');
  const dismiss = sheet.props.onDismiss;
  await fireEvent.press(screen.getByRole('button', { name }));
  await act(async () => {
    await dismiss();
    await dismiss();
  });
}
it('opens both protected lists on one draft and blocks unsupported material sends', async () => {
  const send = jest.fn();
  const view = await render(
    <AttachmentChooserEnabled.Provider value>
      <ReferencePickerEnabled.Provider value>
        <ConversationScreen
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
          onSend={send}
          voiceSelection={{ revision: 2, resolve: jest.fn() }}
        />
      </ReferencePickerEnabled.Provider>
    </AttachmentChooserEnabled.Provider>,
  );
  try {
    const input = () => screen.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input(), 'Unsent draft');
    expect(screen.queryByTestId('conversation-recording-choose')).toBeNull();
    await openSource('녹음');
    await fireEvent.press(
      await screen.findByRole('button', { name: /^Synthetic recording/ }),
    );
    expect(screen.getByTestId('conversation-recording-selection')).toBeTruthy();
    await fireEvent.press(
      screen.getByRole('button', { name: '선택한 녹음 제거' }),
    );
    await openSource('생성된 자료');
    await fireEvent.press(
      await screen.findByRole('button', { name: /^진료 질문/ }),
    );
    expect(await screen.findByText(/생성 자료는 아직 전송/)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    expect(mockRecheck).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByRole('button', { name: /^선택한 생성 자료 제거/ }),
    );
    expect(mockRemove).toHaveBeenCalled();
    expect(input().props.value).toBe('Unsent draft');
  } finally {
    await view.unmount();
  }
});
