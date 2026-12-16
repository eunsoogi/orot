import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { formatDateTime } from '../../i18n';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { openSource } from '../testSupport/openConversationReferencePicker';
import { ConversationScreen } from '../ConversationScreen';
const mockRecheck = jest.fn(async () => true);
let mockSupported = false;
const mockRead = jest.fn();
const mockRemove = jest.fn();
const mockRow = { kind: 'visit_questions', savedAt: '2090-01-01T00:00:00Z' };
let mockAvailable = true;
let mockEmpty = false;
let mockDuplicates = false;
const mockRows = [
  mockRow,
  { ...mockRow, savedAt: '2090-01-01T00:00:37Z' },
  { ...mockRow },
];
jest.mock('../generatedMaterialSelection', () => ({
  generatedMaterialSelection: async () => ({
    rows: mockEmpty ? [] : mockRows,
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
  loadRecentSourceMaterial: async () =>
    (mockDuplicates ? [0, 37, 97, 0] : [0]).map((seconds, index) => ({
      id: 'private-key-' + index,
      key: 'private-key-' + index,
      kind: 'audio_recording',
      title: 'Synthetic recording',
      createdAt: new Date(Date.UTC(2090, 0, 1, 0, 0, seconds)).toISOString(),
    })),
}));
jest.mock('../recordingTranscriptPin', () =>
  require('../testSupport/recordingPinFixture'),
);
jest.mock('../conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => mockAvailable,
    undefined,
    true,
  ),
);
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
it('opens both protected lists on one draft and blocks unsupported material sends', async () => {
  const send = jest.fn();
  const view = await renderDraft(send);
  try {
    const input = () => screen.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input(), 'Unsent draft');
    expect(screen.queryByTestId('conversation-recording-choose')).toBeNull();
    await openSource('녹음', true);
    await openSource('생성된 자료', true);
    expect(input()).toHaveProp('value', 'Unsent draft');
    expect(send).not.toHaveBeenCalled();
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
      expect(within(rows[index]!).getByText(summary)).toBeTruthy();
      await fireEvent.press(rows[index]!);
      const card = within(
        screen.getByTestId('conversation-material-selection'),
      );
      expect(card.getByText('진료 질문')).toBeVisible();
      expect(
        card.getByRole('button', {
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
  const view = await renderDraft(send);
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
async function renderDraft(send: ConversationScreenProps['onSend']) {
  return render(
    <ConversationScreen
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={send}
      voiceSelection={{ revision: 2, resolve: jest.fn() }}
    />,
  );
}
it.each([1, 2, 3])(
  'keeps the exact visible recording through confirmation for row %i',
  async index => {
    mockDuplicates = true;
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const send = jest.fn<
      ReturnType<ConversationScreenProps['onSend']>,
      Parameters<ConversationScreenProps['onSend']>
    >(async (_q, _h, _s, observer) => {
      const source = observer?.selectedRecordingTranscript;
      await source?.confirm?.(
        {
          providerId: 'test',
          modelId: 'model',
          recipient: 'recipient',
          remoteProcessing: true,
        },
        source.signal,
      );
      return { status: 'unavailable' };
    });
    const view = await renderDraft(send);
    try {
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        'Synthetic question',
      );
      await openSource('녹음');
      const rows = await screen.findAllByRole('button', {
        name: /^Synthetic recording/,
      });
      const names = rows.map(row => row.props.accessibilityLabel as string);
      expect(new Set(names).size).toBe(4);
      expect(names.join('')).not.toContain('private-');
      const row = rows[index]!;
      const name = names[index]!.replace(/, 길이 확인 불가$/, '');
      const summary = name.slice('Synthetic recording, '.length);
      expect(summary).toContain(
        index === 3 ? ':00 4번' : ':37 ' + (index + 1) + '번',
      );
      const otherMinute = new Date('2090-01-01T00:01:37Z');
      const visibleDate = index === 2 ? formatDateTime(otherMinute) : summary;
      expect(within(row).getByText(visibleDate)).toBeTruthy();
      expect(within(row).getByText('길이 확인 불가')).toBeTruthy();
      await fireEvent.press(row);
      const card = screen.getByTestId('conversation-recording-selection');
      expect(within(card).getByText(name)).toBeVisible();
      expect(
        within(card).getByRole('button', { name: '선택한 녹음 제거' }),
      ).toBeEnabled();
      expect(send).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      expect(alert.mock.calls[0]?.[0]).toContain(name);
      expect(alert.mock.calls[0]?.[0]).not.toContain('private-');
      expect(
        send.mock.calls[0]?.[3]?.selectedRecordingTranscript?.sourceId,
      ).toBe('private-key-' + index);
    } finally {
      await act(async () => alert.mock.calls[0]?.[2]?.[0]?.onPress?.());
      alert.mockRestore();
      mockDuplicates = false;
      await view.unmount();
    }
  },
);
it.each([true, false])(
  'announces a genuinely empty catalog only with access %s',
  async available => {
    mockAvailable = available;
    mockEmpty = true;
    const send = jest.fn();
    const view = await renderDraft(send);
    try {
      await openSource('생성된 자료');
      const notice = available
        ? '지금 선택할 수 있는 생성 자료가 없어요.'
        : '생성 자료에 접근할 수 없어요. 기기 잠금을 확인하고 다시 시도해 주세요.';
      expect(screen.getByRole('alert', { name: notice })).toBeTruthy();
      expect(screen.getByText(notice)).toBeTruthy();
      expect(send).not.toHaveBeenCalled();
    } finally {
      mockAvailable = true;
      mockEmpty = false;
      await view.unmount();
    }
  },
);
