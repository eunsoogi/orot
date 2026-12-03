import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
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

test('a native photo send failure while Overview is away clears the pending turn without consuming the next draft', async () => {
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  const end = jest.fn();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end,
    subscribe: () => () => undefined,
  });
  const fixture = await directPhotoComposerFixture({ hold: true });
  let rejectNativeStart: (() => void) | undefined;
  fixture.start.mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        rejectNativeStart = () =>
          reject(new Error('Synthetic native transport failure'));
      }),
  );
  jest.mocked(useConversationSessions).mockReturnValue(fixture.store);
  jest.mocked(ports.pick).mockResolvedValue([syntheticDirectJPEG, '/9j/C//Z']);
  const caption = 'Synthetic outgoing caption';
  const nextDraft = 'Only the next draft should remain';
  const overview = () => (
    <ConversationScreen
      navigationRouteKey="test-overview"
      isEntryCurrent={() => true}
      ownsConversationPresentation={() => true}
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={jest.fn()}
      overviewContent={<></>}
    />
  );
  const ui = await render(overview());
  const layoutComposer = async () => {
    for (const [surface, y, height] of [
      ['surface', 0, 152],
      ['overlay', 72, 80],
    ] as const) {
      await fireEvent(
        screen.getByTestId(`conversation-floating-composer-${surface}`),
        'layout',
        { nativeEvent: { layout: { x: 0, y, width: 320, height } } },
      );
    }
  };
  try {
    await layoutComposer();
    await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      caption,
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(fixture.start).toHaveBeenCalledTimes(1));
    const pending = fixture
      .session()
      .currentDisplayMessages?.find(row => row.deliveryPending);
    expect(pending).toMatchObject({ content: caption, photoAttached: true });
    expect(screen.getAllByTestId('conversation-sent-photo-image')).toHaveLength(
      2,
    );
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      nextDraft,
    );
    expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
      nextDraft,
    );

    // Fail an already accepted send while its route has no mounted composer.
    await ui.rerender(<></>);
    expect(fixture.cancel).not.toHaveBeenCalled();
    expect(rejectNativeStart).toBeDefined();
    await act(() => rejectNativeStart?.());
    await waitFor(() => expect(end).toHaveBeenCalledTimes(1));
    await ui.rerender(overview());
    await layoutComposer();
    expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
      nextDraft,
    );
    expect(screen.queryByTestId('overview-pending-photo-body')).toBeNull();
    expect(screen.queryByTestId('conversation-sent-photo-image')).toBeNull();
    expect(screen.queryByText(/전송 중/u)).toBeNull();
    expect(
      fixture
        .session()
        .currentDisplayMessages?.some(row => row.id === pending?.id),
    ).toBeFalsy();
    expect(fixture.start).toHaveBeenCalledTimes(1);
    expect(fixture.ordinary).not.toHaveBeenCalled();
  } finally {
    rejectNativeStart?.();
    await ui.unmount();
    fixture.close();
    AppState.currentState = previousPhase;
  }
});
