import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import '../testSupport/mockSessionsContext';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import * as storedPhotos from '../conversationStoredPhotos';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { useConversationSessions } from '../ConversationSessionsContext';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { DirectPhotoHistoryFixtureTab as Tab } from '../testSupport/DirectPhotoHistoryFixtureTab';
import { expectOutgoingPhotoSequence } from '../testSupport/expectOutgoingPhotoSequence';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';

test.each([
  { count: 1, permission: true, terminal: 'reply' },
  { count: 2, permission: true, terminal: 'reply' },
  { count: 1, permission: false, terminal: 'reply' },
  { count: 2, permission: false, terminal: 'reply' },
  { count: 2, permission: true, terminal: 'protection loss' },
  { count: 2, permission: true, terminal: 'cancel' },
  { count: 2, permission: true, terminal: 'grant replacement' },
  { count: 2, permission: true, terminal: 'session replacement' },
] as const)(
  'Overview and History each show one $count-photo send (lease=$permission) across tab transitions and $terminal',
  async ({ count, permission, terminal }) => {
    const appState = mockDirectPhotoAppState(permission);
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
      const ownerId = f.session().id;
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
        expectOutgoingPhotoSequence(caption, previews);
        expect(history().queryAllByText(/전송 중/u)).toHaveLength(
          sending ? 1 : 0,
        );
      };
      const expectOverviewPhoto = () => {
        expectOutgoingPhotoSequence(caption, previews);
        expect(screen.getAllByText(/전송 중/u)).toHaveLength(1);
      };
      expect(screen.getByTestId('rag-conversation-input').props.value).toBe('');
      expect(f.start).not.toHaveBeenCalled();
      expectNoOutgoingPhoto();
      await act(async () => f.release());
      await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
      expectOverviewPhoto();
      const overviewImages = screen.getAllByTestId(
        'conversation-sent-photo-image',
      );
      await act(() => appState.phase('inactive'));
      expectOverviewPhoto();
      await act(() => appState.phase('active'));
      expectOverviewPhoto();
      overviewImages.forEach((image, i) =>
        expect(screen.getAllByTestId('conversation-sent-photo-image')[i]).toBe(
          image,
        ),
      );
      await view.rerender(<Tab surface="history" />);
      expectHistoryPhoto(true);
      await act(() => appState.phase('inactive'));
      expectHistoryPhoto(true);
      await act(() => appState.phase('background'));
      expectHistoryPhoto(true);
      await act(() => appState.phase('active'));
      expectHistoryPhoto(true);
      await view.rerender(<Tab surface="records" />);
      expect(screen.getByText('Records fixture')).toBeVisible();
      expectNoOutgoingPhoto();
      await act(() => appState.phase('inactive'));
      await view.rerender(<Tab surface="overview" />);
      expectOverviewPhoto();
      await act(() => appState.phase('active'));
      await layoutComposer();
      expectOverviewPhoto();
      await view.rerender(<Tab surface="history" />);
      expectHistoryPhoto(true);
      expect(
        f.session().currentDisplayMessages?.filter(row => row.deliveryPending),
      ).toEqual([pending]);
      expect(f.cancel).not.toHaveBeenCalled();
      expect(f.start).toHaveBeenCalledTimes(1);
      if (terminal === 'reply' || terminal === 'protection loss') {
        const locked = terminal === 'protection loss';
        if (locked) await act(() => appState.loseProtection());
        await act(() => f.completePhoto());
        if (locked) {
          // The answer waits in memory; nothing is written until the unlock.
          expectHistoryPhoto(true);
          expect(f.cancel).not.toHaveBeenCalled();
          await act(() => appState.regainProtection());
        }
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
        if (terminal === 'grant replacement') {
          await act(() => f.retire());
        } else if (terminal === 'session replacement') {
          await view.rerender(<Tab surface="overview" />);
          expectOverviewPhoto();
          await act(() => f.store.create());
          expect(f.session().id).not.toBe(ownerId);
          expectNoOutgoingPhoto();
          await act(() => f.store.select(ownerId));
        } else {
          await view.rerender(<Tab surface="overview" />);
          expectOverviewPhoto();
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
        await view.rerender(<Tab surface="overview" />);
        expectRevokedPhotoGone();
      }
      expect(f.ordinary).not.toHaveBeenCalled();
      expect(appState.end).toHaveBeenCalledTimes(permission ? 1 : 0);
    } finally {
      await view.unmount();
      f.close();
      readStored.mockRestore();
      appState.restore();
    }
  },
);
