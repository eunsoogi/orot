import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { ConversationReadOnlyRoute } from '../../aiFeatures/integration/ConversationReadOnlyRoute';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import * as nativeProtection from '../../storage/nativeProtectedData';
import * as storedPhotos from '../conversationStoredPhotos';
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

function Tab({ surface }: { surface: 'overview' | 'history' | 'records' }) {
  const route = () => surface !== 'records';
  const canAct = useConversationVisibility(route, false, false, true);
  const canPaint = useConversationVisibility(route, false, false);
  if (surface === 'history') {
    return (
      <ConversationReadOnlyRoute
        navigationRouteKey="test-history"
        isEntryCurrent={canAct}
        ownsConversationPresentation={canPaint}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        services={{} as AiFeatureServices}
      />
    );
  }
  return surface === 'overview' ? (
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
  { count: 2, terminal: 'cancel' },
] as const)(
  'only History shows the same $count-photo send across tab transitions and $terminal',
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
    const witness = jest
      .spyOn(nativeProtection, 'createNativeProtectedDataWitness')
      .mockReturnValue({
        isForeground: () => AppState.currentState === 'active',
        readAvailability: async () => protectedData,
        confirmAvailable: async () => protectedData,
        subscribeToLoss: () => () => {},
      });
    const stored = new Map<string, readonly string[]>();
    let local!: ReturnType<typeof storedPhotos.createConversationStoredPhotos>;
    const f = await directPhotoComposerFixture({
      hold: true,
      holdGrant: true,
      storeDirectPhoto: (...args) => local.store(...args),
    });
    local = storedPhotos.createConversationStoredPhotos(
      async () => f.storage,
      () => ({
        save: async (reply, _session, _version, images) => {
          stored.set(reply, images);
          return true;
        },
        read: async reply => stored.get(reply),
        reconcile: async () => true,
      }),
    );
    const readStored = jest
      .spyOn(storedPhotos, 'readStoredConversationPhoto')
      .mockImplementation(local.read);
    jest.mocked(useConversationSessions).mockReturnValue(f.store);
    const previews =
      count === 1 ? [syntheticDirectJPEG] : [syntheticDirectJPEG, '/9j/C//Z'];
    jest
      .mocked(ports.pick)
      .mockResolvedValue(count === 1 ? previews[0]! : previews);
    const view = await render(<Tab surface="overview" />);
    try {
      const caption =
        count === 2
          ? 'Synthetic outgoing caption '.repeat(8).trim()
          : 'Synthetic outgoing caption';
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
      await waitFor(() => expect(ports.grant).toHaveBeenCalled());
      const pending = f
        .session()
        .currentDisplayMessages?.find(row => row.deliveryPending);
      expect(pending).toMatchObject({ role: 'user', content: caption });
      const expectNoOutgoingPhoto = () => {
        expect(screen.queryByText(caption)).toBeNull();
        expect(
          screen.queryAllByTestId('conversation-sent-photo-image'),
        ).toHaveLength(0);
        expect(screen.queryByText(/전송 중/u)).toBeNull();
      };
      const history = () =>
        within(screen.getByTestId('conversation-read-only-transcript'));
      const expectHistoryPhoto = (sending: boolean) => {
        expect(history().getAllByText(caption)).toHaveLength(1);
        expect(history().getByText(caption)).toBeVisible();
        const images = history().getAllByTestId(
          'conversation-sent-photo-image',
        );
        expect(images.map(image => image.props.source.uri)).toEqual(
          previews.map(image => 'data:image/jpeg;base64,' + image),
        );
        expect(history().queryAllByText(/전송 중/u)).toHaveLength(
          sending ? 1 : 0,
        );
      };
      expect(screen.getByTestId('rag-conversation-input').props.value).toBe('');
      expect(f.start).not.toHaveBeenCalled();
      expectNoOutgoingPhoto();
      await act(async () => f.release());
      await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
      expectNoOutgoingPhoto();
      await view.rerender(<Tab surface="history" />);
      expectHistoryPhoto(true);
      await act(() => phase('inactive'));
      expect(screen.queryByTestId('conversation-sent-photo-image')).toBeNull();
      await act(() => phase('background'));
      expect(screen.queryByTestId('conversation-sent-photo-image')).toBeNull();
      await act(() => phase('active'));
      expectHistoryPhoto(true);
      await view.rerender(<Tab surface="records" />);
      expect(screen.getByText('Records fixture')).toBeVisible();
      expectNoOutgoingPhoto();
      await view.rerender(<Tab surface="overview" />);
      await layoutComposer();
      expectNoOutgoingPhoto();
      await view.rerender(<Tab surface="history" />);
      expectHistoryPhoto(true);
      expect(
        f.session().currentDisplayMessages?.filter(row => row.deliveryPending),
      ).toEqual([pending]);
      expect(f.cancel).not.toHaveBeenCalled();
      expect(f.start).toHaveBeenCalledTimes(1);
      if (terminal === 'reply') {
        await act(() => f.completePhoto());
        await waitFor(() => expectHistoryPhoto(false));
        expect(
          f
            .session()
            .currentDisplayMessages?.filter(row => row.role === 'user'),
        ).toEqual([
          {
            ...pending,
            deliveryPending: undefined,
            directPhotoStorageSettled: true,
          },
        ]);
        await view.rerender(<Tab surface="overview" />);
        await layoutComposer();
        expectNoOutgoingPhoto();
        await view.rerender(<Tab surface="history" />);
        await waitFor(() => expectHistoryPhoto(false));
      } else {
        if (terminal === 'protection loss') {
          await act(() => {
            protectedData = false;
            for (const listener of [...native])
              listener({ kind: 'protectedData', available: false });
          });
        } else {
          await view.rerender(<Tab surface="overview" />);
          await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
          await view.rerender(<Tab surface="history" />);
        }
        await waitFor(() =>
          expect(f.cancel).toHaveBeenCalledWith('image-request'),
        );
        const expectRevokedPhotoGone = () => {
          expectNoOutgoingPhoto();
          expect(f.session().currentDisplayMessages ?? []).not.toContainEqual(
            expect.objectContaining({ id: pending?.id }),
          );
        };
        expectRevokedPhotoGone();
        await act(() => f.completePhoto());
        expectRevokedPhotoGone();
      }
      expect(f.ordinary).not.toHaveBeenCalled();
      expect(end).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      f.close();
      AppState.currentState = previousPhase;
      appStateSubscription.mockRestore();
      readStored.mockRestore();
      witness.mockRestore();
    }
  },
);
