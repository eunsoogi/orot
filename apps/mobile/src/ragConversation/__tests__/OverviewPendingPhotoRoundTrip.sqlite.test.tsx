import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  AppState,
  ScrollView,
  StyleSheet,
  Text,
  type AppStateStatus,
} from 'react-native';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { ConversationScreen } from '../ConversationScreen';
import { useConversationSessions } from '../ConversationSessionsContext';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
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

test.each([
  { count: 1, terminal: 'reply' },
  { count: 2, terminal: 'protection loss' },
] as const)(
  'the active Overview shows the same accepted $count-photo turn across foreground and tab transitions before $terminal',
  async ({ count, terminal }) => {
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    const phases = new Set<(phase: AppStateStatus) => void>();
    const appStateSubscription = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, cb) => {
        phases.add(cb);
        return {
          remove: () => {
            phases.delete(cb);
          },
        };
      });
    const native = new Set<(event: ConversationExecutionEvent) => void>();
    const phase = (next: AppStateStatus) => {
      AppState.currentState = next;
      for (const listener of [...phases]) listener(next);
      for (const listener of [...native])
        listener({ kind: next === 'active' ? 'foreground' : 'phase' });
    };
    const end = jest.fn();
    let protectedData = true;
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'background',
      protectedDataAvailable: async () => protectedData,
      begin: async () => true,
      isActive: async () => true,
      end,
      subscribe(listener) {
        native.add(listener);
        return () => {
          native.delete(listener);
        };
      },
    });
    const f = await directPhotoComposerFixture({ hold: true, holdGrant: true });
    jest.mocked(useConversationSessions).mockReturnValue(f.store);
    const previews =
      count === 1 ? [syntheticDirectJPEG] : [syntheticDirectJPEG, '/9j/C//Z'];
    jest
      .mocked(ports.pick)
      .mockResolvedValue(count === 1 ? previews[0]! : previews);
    const view = await render(<Tab overview />);
    try {
      const caption =
        count === 2
          ? 'Synthetic outgoing caption '.repeat(8).trim()
          : 'Synthetic outgoing caption';
      const layoutComposer = async () => {
        await fireEvent(
          screen.getByTestId('conversation-floating-composer-surface'),
          'layout',
          {
            nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 152 } },
          },
        );
        await fireEvent(
          screen.getByTestId('conversation-floating-composer-overlay'),
          'layout',
          {
            nativeEvent: { layout: { x: 0, y: 72, width: 320, height: 80 } },
          },
        );
      };
      await layoutComposer();
      const reading = screen.getByTestId('navigation-route-scroll');
      await fireEvent.scroll(reading, {
        nativeEvent: {
          contentOffset: { x: 0, y: 280 },
          layoutMeasurement: { width: 320, height: 550 },
          contentSize: { width: 320, height: 1350 },
        },
      });
      const jump = jest.spyOn(ScrollView.prototype, 'scrollTo');
      await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        caption,
      );
      await fireEvent(
        screen.getByTestId('rag-conversation-send'),
        'composerPress',
      );
      await waitFor(() => expect(ports.grant).toHaveBeenCalled());
      const pending = f
        .session()
        .currentDisplayMessages?.find(row => row.deliveryPending);
      expect(pending).toMatchObject({ role: 'user', content: caption });
      const expectPending = () => {
        expect(screen.getAllByText(caption)).toHaveLength(1);
        expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
          '',
        );
        const dock = screen.getByTestId(
          'conversation-floating-composer-overlay',
        );
        const companion = screen.getByTestId('conversation-composer-companion');
        // Overflow can paint without being a hittable native descendant.
        expect(dock).not.toContainElement(companion);
        expect(
          screen.getByTestId('conversation-floating-composer-surface'),
        ).toContainElement(companion);
        const pendingPhoto = within(companion);
        expect(pendingPhoto.getByText(caption)).toBeVisible();
        expect(pendingPhoto.getByText(/전송 중/u)).toBeVisible();
        const body = within(
          pendingPhoto.getByTestId('overview-pending-photo-body'),
        );
        expect(body.getByText(caption)).toBeVisible();
        expect(body.queryByText(/전송 중/u)).toBeNull();
        expect(StyleSheet.flatten(companion.props.style)).toMatchObject({
          bottom: 80,
          maxHeight: 72,
        });
        expect(
          screen
            .getAllByTestId('conversation-sent-photo-image')
            .map(image => image.props.source.uri),
        ).toEqual(previews.map(image => 'data:image/jpeg;base64,' + image));
        expect(
          f
            .session()
            .currentDisplayMessages?.filter(row => row.deliveryPending),
        ).toEqual([pending]);
      };
      // Holding the grant isolates accepted draft paint from provider startup.
      expect(f.start).not.toHaveBeenCalled();
      expectPending();
      await act(async () => f.release());
      await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
      expectPending();
      expect(within(reading).queryByText(caption)).toBeNull();
      expect(jump).not.toHaveBeenCalled();
      jump.mockRestore();

      // Foreground event alone must restore the authorized paint without another provider event.
      await act(() => phase('inactive'));
      expect(screen.queryByTestId('conversation-sent-photo-image')).toBeNull();
      await act(() => phase('background'));
      expect(screen.queryByTestId('conversation-sent-photo-image')).toBeNull();
      await act(() => phase('active'));
      expectPending();

      // Leaving Overview replaces its view while the same app-owned store stays alive.
      await view.rerender(<Tab overview={false} />);
      expect(screen.getByText('Records fixture')).toBeVisible();
      expect(screen.queryByTestId('conversation-sent-photo-image')).toBeNull();
      await view.rerender(<Tab overview />);
      await layoutComposer();
      expectPending();
      expect(f.cancel).not.toHaveBeenCalled();
      expect(f.start).toHaveBeenCalledTimes(1);

      if (terminal === 'reply') {
        await act(() => f.completePhoto());
        await waitFor(() =>
          expect(
            f
              .session()
              .currentDisplayMessages?.find(row => row.id === pending?.id),
          ).toMatchObject({ content: caption, deliveryPending: undefined }),
        );
      } else {
        await act(() => {
          protectedData = false;
          for (const listener of [...native])
            listener({ kind: 'protectedData', available: false });
        });
        expect(f.cancel).toHaveBeenCalledWith('image-request');
        await act(() => f.completePhoto());
        expect(
          f
            .session()
            .currentDisplayMessages?.some(row => row.id === pending?.id),
        ).toBeFalsy();
      }
      expect(screen.queryByTestId('conversation-sent-photo-image')).toBeNull();
      expect(screen.queryByText(/전송 중/u)).toBeNull();
      expect(f.ordinary).not.toHaveBeenCalled();
      expect(end).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      f.close();
      AppState.currentState = previousPhase;
      appStateSubscription.mockRestore();
    }
  },
);
