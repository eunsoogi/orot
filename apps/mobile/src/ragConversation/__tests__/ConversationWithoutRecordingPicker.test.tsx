import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import { ConversationScreen } from '../ConversationScreen';
import type { ConversationScreenProps } from '../ConversationScreenProps';

const mockStartVoice = jest.fn();
const mockPickImage = jest.fn();

jest.mock('../useConversationDirectPhoto', () => {
  const { createConversationPhotoConsentController } = jest.requireActual<
    typeof import('../conversationPhotoConsentController')
  >('../conversationPhotoConsentController');
  const groupReview = createConversationPhotoConsentController();
  return {
    useConversationDirectPhoto: () => ({
      available: true,
      state: {},
      pick: mockPickImage,
      groupReview,
    }),
  };
});

jest.mock('../../voiceConversation/ConversationVoiceEntry', () => {
  const React = require('react');
  const { Pressable } = require('react-native');
  return {
    ConversationVoiceEntry: () =>
      React.createElement(Pressable, {
        accessibilityRole: 'button',
        accessibilityLabel: 'Synthetic Live voice',
        onPress: mockStartVoice,
      }),
  };
});

test('the mounted composer routes photos via the plus sheet without a separate recording icon', async () => {
  let signal: AbortSignal | undefined;
  const send = jest.fn<
    ReturnType<ConversationScreenProps['onSend']>,
    Parameters<ConversationScreenProps['onSend']>
  >((_text, _history, owner) => {
    signal = owner;
    return new Promise(resolve =>
      owner?.addEventListener('abort', () =>
        resolve({
          status: 'answer',
          answer: 'Synthetic result',
          citations: [],
        }),
      ),
    );
  });
  const view = await render(
    <ConversationScreen
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={send}
      voiceSelection={{ revision: 1, resolve: jest.fn() }}
    />,
  );
  expect(screen.queryByTestId('conversation-recording-choose')).toBeNull();
  expect(screen.queryByTestId('conversation-recording-selection')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const dismissed = screen.getByTestId('conversation-attachment-sheet').props
    .onDismiss;
  await fireEvent.press(screen.getByRole('button', { name: '사진' }));
  await act(async () => {
    await dismissed();
  });
  expect(mockPickImage).toHaveBeenCalledTimes(1);
  await fireEvent.press(
    screen.getByRole('button', { name: 'Synthetic Live voice' }),
  );
  expect(mockStartVoice).toHaveBeenCalledTimes(1);
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    'Synthetic message',
  );
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0]?.[0]).toBe('Synthetic message');
  expect(send.mock.calls[0]?.[3]?.selectedRecordingTranscript).toBeUndefined();
  await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
  await waitFor(() => expect(signal?.aborted).toBe(true));
  await view.unmount();
});

test('the Overview Conversation home opens the unified attachment sheet and preserves drafts on dismiss', async () => {
  mockPickImage.mockClear();
  const send = jest.fn();
  const view = await render(
    <ConversationScreen
      navigationRouteKey="overview-home"
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={send}
      overviewContent={<></>}
      voiceSelection={{ revision: 1, resolve: jest.fn() }}
    />,
  );
  try {
    expect(screen.queryByTestId('conversation-recording-choose')).toBeNull();
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      '홈 초안 유지',
    );
    await fireEvent.press(
      screen.getByRole('button', { name: '첨부 항목 선택' }),
    );
    const sheet = screen.getByTestId('conversation-attachment-sheet');
    const dismissCancel = sheet.props.onDismiss;
    expect(screen.getByRole('button', { name: '사진' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '녹음' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '생성된 자료' })).toBeEnabled();
    for (const name of ['파일', '건강 기록']) {
      expect(
        screen.getByRole('button', { name: new RegExp('^' + name) }),
      ).toBeDisabled();
    }
    await fireEvent.press(screen.getByRole('button', { name: '취소' }));
    await act(async () => {
      await dismissCancel();
    });
    expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
      '홈 초안 유지',
    );
    expect(mockPickImage).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    await fireEvent.press(
      screen.getByRole('button', { name: '첨부 항목 선택' }),
    );
    const dismissPhoto = screen.getByTestId('conversation-attachment-sheet')
      .props.onDismiss;
    await fireEvent.press(screen.getByRole('button', { name: '사진' }));
    await act(async () => {
      await dismissPhoto();
    });
    expect(mockPickImage).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
      '홈 초안 유지',
    );
    expect(send).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
  }
});

test('Overview stages only the current file after the sheet has closed', async () => {
  mockPickImage.mockClear();
  const send = jest.fn();
  const name = 'ConversationFilePickerModule';
  const previous = Object.getOwnPropertyDescriptor(NativeModules, name);
  const receipt = { id: 'local', mediaType: 'text/plain', byteCount: 6 };
  let finish!: (item: typeof receipt | null) => void;
  const pickFile = jest.fn(
    () =>
      new Promise<typeof receipt | null>(resolve => {
        finish = resolve;
      }),
  );
  const removeFile = jest.fn(async () => null);
  const consumeVerifiedOriginal = jest.fn();
  // Exercise the real wrapper, sheet and composer with only the OS replaced.
  Object.defineProperty(NativeModules, name, {
    configurable: true,
    value: {
      pickFile,
      removeFile,
      invalidateDraft: jest.fn(async () => null),
      consumeVerifiedOriginal,
    },
  });
  const home = (revision: number) => (
    <ConversationScreen
      navigationRouteKey="overview-home"
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={send}
      overviewContent={<></>}
      voiceSelection={{ revision, resolve: jest.fn() }}
    />
  );
  const view = await render(home(1));
  const input = () => screen.getByTestId('rag-conversation-input');
  const press = (label: string) =>
    fireEvent.press(screen.getByRole('button', { name: label }));
  const choose = async (count: number) => {
    await press('첨부 항목 선택');
    const sheet = screen.getByTestId('conversation-attachment-sheet');
    const dismiss = sheet.props.onDismiss;
    expect(screen.getByRole('button', { name: '사진' })).toBeEnabled();
    const health = screen.getByRole('button', { name: /^건강 기록/ });
    expect(health).toBeDisabled();
    await press('파일');
    expect(pickFile).toHaveBeenCalledTimes(count - 1);
    await act(async () => {
      await dismiss();
      await dismiss();
    });
    expect(pickFile).toHaveBeenCalledTimes(count);
  };
  try {
    await fireEvent.changeText(input(), '파일 질문 유지');
    await choose(1);
    await act(async () => finish(null));
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
    expect(input().props.value).toBe('파일 질문 유지');

    await choose(2);
    const late = finish;
    await view.rerender(home(2));
    await choose(3);
    await act(async () => finish(receipt));
    expect(screen.getByText('TXT 파일 · 6 B')).toBeTruthy();
    await act(async () => late({ ...receipt, id: 'late' }));
    expect(removeFile).toHaveBeenCalledWith(
      expect.stringMatching(/:overview-home:1$/),
      'late',
    );
    await press('첨부 파일 제거');
    expect(removeFile).toHaveBeenCalledWith(
      expect.stringMatching(/:overview-home:2$/),
      'local',
    );
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
    expect(input().props.value).toBe('파일 질문 유지');
    expect(mockPickImage).not.toHaveBeenCalled();
    expect(consumeVerifiedOriginal).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    if (previous) Object.defineProperty(NativeModules, name, previous);
    else Reflect.deleteProperty(NativeModules, name);
  }
});
