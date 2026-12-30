import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ConversationScreen } from '../ConversationScreen';
import { ReferencePickerEnabled } from '../ConversationReferenceActions';

const mockRead = jest.fn(async () => undefined);
const mockRemove = jest.fn();
const mockRow = { kind: 'visit_questions', savedAt: '2090-01-01T00:00:00Z' };
jest.mock('../generatedMaterialSelection', () => ({
  generatedMaterialSelection: async () => ({
    rows: [mockRow],
    remove: mockRemove,
    pick: async () => ({
      preview: mockRow,
      retired: () => false,
      read: mockRead,
    }),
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
jest.mock('../conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => true,
    undefined,
    true,
  ),
);
// Consume the same callbacks as a dismissed shared sheet, without mounting
// another source's picker or treating the trailing slot as a production entry.
jest.mock('../../voiceConversation/ConversationVoiceEntry', () => {
  const React = require('react');
  const { Pressable } = require('react-native');
  const {
    ConversationReferenceActions,
  } = require('../ConversationReferenceActions');
  return {
    ConversationVoiceEntry: () => {
      const actions = React.useContext(ConversationReferenceActions);
      return actions
        ? ['recordings', 'materials'].map(key =>
            React.createElement(Pressable, {
              key,
              testID: key,
              onPress: actions[key],
            }),
          )
        : null;
    },
  };
});

it('opens both protected lists on one draft and does not send material that cannot be read', async () => {
  const send = jest.fn();
  const view = await render(
    <ReferencePickerEnabled.Provider value>
      <ConversationScreen
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={send}
        voiceSelection={{ revision: 2, resolve: jest.fn() }}
      />
    </ReferencePickerEnabled.Provider>,
  );
  try {
    const input = () => screen.getByTestId('rag-conversation-input');
    const strip = () =>
      within(
        within(
          screen.getByTestId('rag-conversation-composer-field'),
        ).getByTestId('conversation-photo-tray'),
      );
    await fireEvent.changeText(input(), 'Unsent draft');
    expect(screen.queryByTestId('conversation-recording-choose')).toBeNull();
    await fireEvent.press(screen.getByTestId('recordings'));
    await fireEvent.press(
      await screen.findByRole('button', { name: /^Synthetic recording/ }),
    );
    expect(
      strip().getByTestId('conversation-recording-selection'),
    ).toBeVisible();
    await fireEvent.press(
      screen.getByRole('button', { name: '선택한 녹음 제거' }),
    );
    await fireEvent.press(screen.getByTestId('materials'));
    await fireEvent.press(
      await screen.findByRole('button', { name: /^진료 질문/ }),
    );
    expect(screen.queryByText(/생성 자료는 아직 전송/)).toBeNull();
    expect(
      strip().getByTestId('conversation-material-selection'),
    ).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    expect(mockRead).toHaveBeenCalledTimes(1);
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
