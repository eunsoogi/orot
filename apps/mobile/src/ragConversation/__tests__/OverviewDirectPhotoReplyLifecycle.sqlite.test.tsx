import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, Dimensions, Text } from 'react-native';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { ConversationScreen } from '../ConversationScreen';
import { useConversationSessions } from '../ConversationSessionsContext';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';
import { expectOutgoingPhotoSequence } from '../testSupport/expectOutgoingPhotoSequence';

jest.mock('../ConversationSessionsContext', () => ({
  ...jest.requireActual('../ConversationSessionsContext'),
  useConversationSessions: jest.fn(),
}));
jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../conversationExecutionNative');

function Tab({ overview }: { overview: boolean }) {
  const route = () => overview;
  const canAct = useConversationVisibility(route, false, false, true);
  const canPaint = useConversationVisibility(route, false, false);
  return overview ? (
    <ConversationScreen
      navigationRouteKey="test-overview"
      isEntryCurrent={canAct}
      ownsConversationPresentation={canPaint}
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={jest.fn()}
      overviewContent={<Text>Overview fixture</Text>}
    />
  ) : (
    <Text>Records fixture</Text>
  );
}

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: true,
    value: { name: 'Synthetic Assistant', avatar: 'neutral' },
    edit: jest.fn(),
  }),
}));

test('accepted photo profile activity settles into one dismissible reply without deleting live History', async () => {
  const previousPhase = AppState.currentState;
  const previousWindow = Dimensions.get('window');
  AppState.currentState = 'active';
  Dimensions.set({ window: { ...previousWindow, fontScale: 1 } });
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
  const f = await directPhotoComposerFixture({ hold: true });
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  jest.mocked(ports.pick).mockResolvedValue(syntheticDirectJPEG);
  const ui = await render(<Tab overview />);
  try {
    await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      'Synthetic photo with caption',
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('assistant-current-activity')).toBeVisible();
    expect(f.session().busy).toBe(false);

    await ui.rerender(<Tab overview={false} />);
    expect(screen.queryByTestId('assistant-current-activity')).toBeNull();
    await ui.rerender(<Tab overview />);
    expect(screen.getByTestId('assistant-current-activity')).toBeVisible();
    await act(() => f.completePhoto());
    const final = await waitFor(() => {
      const row = f.session().currentDisplayMessages?.at(-1);
      expect(row?.directPhotoReply).toBe(true);
      return row!;
    });
    expect(screen.queryByTestId('assistant-current-activity')).toBeNull();
    const bubble = await screen.findByRole('button', { name: final.content });
    await fireEvent.press(bubble);
    expect(screen.queryByRole('button', { name: final.content })).toBeNull();
    expect(f.session().currentDisplayMessages?.at(-1)).toEqual(final);
    expect(f.start).toHaveBeenCalledTimes(1);
  } finally {
    ui.unmount();
    f.store.dispose();
    Dimensions.set({ window: previousWindow });
    AppState.currentState = previousPhase;
  }
});

test('large-text Overview keeps the composer and spoken activity during a two-photo send', async () => {
  const previousPhase = AppState.currentState;
  const previousWindow = Dimensions.get('window');
  AppState.currentState = 'active';
  Dimensions.set({
    window: { ...previousWindow, width: 402, height: 874, fontScale: 3.12 },
  });
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
  const f = await directPhotoComposerFixture({ hold: true });
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  const photos = [syntheticDirectJPEG, '/9j/C//Z'];
  const caption = 'Synthetic outgoing caption';
  jest.mocked(ports.pick).mockResolvedValue(photos);
  const ui = await render(<Tab overview />);
  const measure = (id: string, height: number) =>
    fireEvent(screen.getByTestId(id), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 402, height } },
    });
  try {
    await measure('conversation-floating-composer-overlay', 174);
    await measure('assistant-floating-profile-frame', 129);
    const placeholderMeasurement = () =>
      screen.getByTestId('rag-conversation-placeholder-measurement', {
        includeHiddenElements: true,
      });
    const input = () => screen.getByTestId('rag-conversation-input');
    await fireEvent(placeholderMeasurement(), 'layout', {
      nativeEvent: { layout: { width: 198, height: 174 } },
    });
    expect(input()).toHaveStyle({ height: 174 });
    await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
    await fireEvent.changeText(input(), caption);
    expect(screen.queryAllByTestId('conversation-sent-photo-image')).toEqual(
      [],
    );
    expect(screen.queryByText(caption)).toBeNull();
    expect(screen.queryByText(/전송 중/u)).toBeNull();
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
    // At first Send the empty editor cannot retain the old wrapped hint's height.
    expect(input().props.placeholder).toBe('메시지');
    expect(input().props.accessibilityLabel).toBe('기록에 관해 물어보세요');
    expect(input()).toHaveStyle({ height: 91 });
    const pending = f
      .session()
      .currentDisplayMessages?.filter(row => row.deliveryPending);
    expect(pending).toEqual([
      expect.objectContaining({
        content: caption,
        directPhotoTurnId: expect.any(String),
        photoAttached: true,
        role: 'user',
      }),
    ]);
    expectOutgoingPhotoSequence(caption, photos);
    expect(screen.getAllByText(/전송 중/u)).toHaveLength(1);
    expect(screen.getByTestId('assistant-floating-identity')).toBeVisible();
    expect(
      screen.getByTestId('assistant-floating-identity').props
        .accessibilityLabel,
    ).toContain('응답을 기다리고 있어요');
    expect(screen.queryByTestId('assistant-current-activity')).toBeNull();
    await fireEvent.changeText(input(), '다음 질문');
    expect(input().props.value).toBe('다음 질문');
    expect(input()).not.toHaveStyle({ height: 91 });

    await act(() => f.completePhoto());
    const reply = await screen.findByRole('button', {
      name: '합성 이미지 설명',
    });
    expect(reply).toBeVisible();
    const settled = f.session().currentDisplayMessages;
    expect(settled?.at(-1)).toMatchObject({
      directPhotoReply: true,
      directPhotoTurnId: pending?.[0]?.directPhotoTurnId,
    });
    expect(settled?.filter(row => row.deliveryPending)).toEqual([]);
    expect(screen.queryAllByTestId('conversation-sent-photo-image')).toEqual(
      [],
    );
    expect(screen.queryByText(caption)).toBeNull();
    expect(screen.queryByText(/전송 중/u)).toBeNull();
    expect(input().props.value).toBe('다음 질문');
  } finally {
    await ui.unmount();
    f.close();
    Dimensions.set({ window: previousWindow });
    AppState.currentState = previousPhase;
  }
});
