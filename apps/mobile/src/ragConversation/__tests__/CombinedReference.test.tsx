import { fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationScreen } from '../ConversationScreen';

const mockRecheck = jest.fn(async () => true);
let mockSupported = false;
const mockRead = jest.fn();
const mockRemove = jest.fn();
const mockRow = { kind: 'visit_questions', savedAt: '2090-01-01T00:00:00Z' };
const mockRows = [
  mockRow,
  { ...mockRow, savedAt: '2090-01-01T00:00:37Z' },
  { ...mockRow },
];
jest.mock('../generatedMaterialSelection', () => ({
  generatedMaterialSelection: async () => ({
    rows: mockRows,
    remove: mockRemove,
    pick: async (preview: typeof mockRow) => ({
      preview,
      ...(mockSupported ? { read: mockRead, holdRevision: jest.fn() } : {}),
      recheck: mockRecheck,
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
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
  }),
}));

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
    <ConversationScreen
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={send}
      voiceSelection={{ revision: 2, resolve: jest.fn() }}
    />,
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
    for (const [index, seconds] of ['00', '37', '00'].entries()) {
      await openSource('생성된 자료');
      const rows = await screen.findAllByRole('button', { name: /^진료 질문/ });
      expect(rows).toHaveLength(3);
      const names = rows.map(row => row.props.accessibilityLabel as string);
      expect(new Set(names).size).toBe(3);
      const name = names[index]!;
      const summary = name.slice('진료 질문, '.length);
      expect(summary).toContain(':' + seconds);
      expect(screen.getByText(summary)).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name }));
      expect(screen.getByText('진료 질문 ' + summary)).toBeTruthy();
      expect(
        screen.getByRole('button', {
          name: '선택한 생성 자료 제거, 진료 질문 ' + summary,
        }),
      ).toBeTruthy();
      expect(await screen.findByText(/생성 자료는 아직 전송/)).toBeTruthy();
      expect(send).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      expect(mockRecheck).toHaveBeenCalledTimes(index + 1);
      expect(send).not.toHaveBeenCalled();
      await fireEvent.press(
        screen.getByRole('button', { name: /^선택한 생성 자료 제거/ }),
      );
      expect(mockRemove).toHaveBeenCalled();
    }
    expect(input().props.value).toBe('Unsent draft');
  } finally {
    await view.unmount();
  }
});

it('passes the exact selection to the stock sender only after a send tap', async () => {
  mockSupported = true;
  const send = jest.fn(async () => ({ status: 'unavailable' as const }));
  const view = await render(
    <ConversationScreen
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={send}
      voiceSelection={{ revision: 2, resolve: jest.fn() }}
    />,
  );
  try {
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      'Synthetic question',
    );
    await openSource('생성된 자료');
    await fireEvent.press(
      (await screen.findAllByRole('button', { name: /^진료 질문/ }))[1]!,
    );
    expect(await screen.findByText(/처리할 모델과 수신자/)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toContainEqual(
      expect.objectContaining({
        inputOrigin: 'composer',
        selectedMaterial: expect.objectContaining({
          read: mockRead,
          confirm: expect.any(Function),
        }),
      }),
    );
    expect(mockRead).not.toHaveBeenCalled();
  } finally {
    mockSupported = false;
    await view.unmount();
  }
});
