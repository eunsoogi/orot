import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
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
    value: { name: 'Synthetic Assistant', avatar: 'sparkles' },
    edit: jest.fn(),
  }),
}));

test('accepted photo profile activity settles into one dismissible reply without deleting live History', async () => {
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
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
    AppState.currentState = previousPhase;
  }
});
