import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, Dimensions, Text } from 'react-native';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { ConversationScreen } from '../ConversationScreen';
import { useConversationSessions } from '../ConversationSessionsContext';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';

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

test('large-text pending photos share the measured lane with the Sending receipt', async () => {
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
  jest.mocked(ports.pick).mockResolvedValue([syntheticDirectJPEG, '/9j/C//Z']);
  const ui = await render(<Tab overview />);
  const measure = (id: string, height: number) =>
    fireEvent(screen.getByTestId(id), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 402, height } },
    });
  try {
    await measure('conversation-floating-composer-surface', 416);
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
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      'Synthetic outgoing caption',
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
    // At first Send the empty editor cannot retain the old wrapped hint's height.
    expect(input().props.placeholder).toBe('메시지');
    expect(input().props.accessibilityLabel).toBe('기록에 관해 물어보세요');
    expect(input()).toHaveStyle({ height: 91 });
    // The pending receipt remains visible inside the gap between profile and dock.
    const companion = screen.getByTestId('conversation-composer-companion');
    expect(companion).toHaveStyle({ bottom: 174, maxHeight: 113 });
    expect(companion).toContainElement(screen.getByText(/전송 중/u));
    expect(companion).toContainElement(
      screen.getByText('Synthetic outgoing caption'),
    );
    expect(screen.getByTestId('assistant-floating-identity')).toBeVisible();
    expect(
      screen.getByTestId('assistant-floating-identity').props
        .accessibilityLabel,
    ).toContain('응답을 기다리고 있어요');
    expect(screen.queryByTestId('assistant-current-activity')).toBeNull();

    await measure('assistant-floating-profile-frame', 147);
    expect(companion).toHaveStyle({ maxHeight: 95 });
    // The phone capture showed the caption borrowing only the width left by the receipt.
    const lane = screen.getByTestId('overview-pending-photo-lane');
    const body = within(lane).getByTestId('overview-pending-photo-body');
    expect(
      within(body).queryAllByTestId('conversation-sent-photo-image'),
    ).toHaveLength(0);
    expect(body).toHaveStyle({ alignSelf: 'stretch' });
    const photoRow = within(lane).getByTestId(
      'overview-pending-photo-previews',
    );
    expect(photoRow).toHaveStyle({ flexDirection: 'row', flexShrink: 0 });
    expect(
      within(photoRow).getAllByTestId('conversation-sent-photo-image'),
    ).toHaveLength(2);
    const receipt = within(photoRow).getByText('전송 중');
    expect(receipt.props.accessibilityLabel).toContain('전송 중');
    expect(receipt.props.accessibilityLabel).toMatch(/\d/u);
    expect(
      within(body).queryByTestId('conversation-message-receipt'),
    ).toBeNull();
    const caption = within(body).getByTestId('conversation-user-message');
    expect(caption).toHaveTextContent('Synthetic outgoing caption');
    expect(caption.props.accessibilityLabel).toBe('Synthetic outgoing caption');
    expect(caption.props.numberOfLines).toBeUndefined();
    await measure('conversation-floating-composer-overlay', 101);
    expect(companion).toHaveStyle({ bottom: 101, maxHeight: 168 });
    await fireEvent.changeText(input(), '다음 질문');
    expect(input().props.value).toBe('다음 질문');
    expect(input()).not.toHaveStyle({ height: 91 });
    expect(within(body).getByText('Synthetic outgoing caption')).toBeVisible();
  } finally {
    await ui.unmount();
    f.close();
    Dimensions.set({ window: previousWindow });
    AppState.currentState = previousPhase;
  }
});
