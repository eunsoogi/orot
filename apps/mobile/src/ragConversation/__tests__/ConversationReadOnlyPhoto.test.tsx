import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { ConversationReadOnlyRoute } from '../../aiFeatures/integration/ConversationReadOnlyRoute';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import * as nativeProtection from '../../storage/nativeProtectedData';
import * as storedPhotos from '../conversationStoredPhotos';
import { createConversationSessions } from '../conversationSessions';
import * as sessions from '../ConversationSessionsContext';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { expectOutgoingPhotoSequence } from '../testSupport/expectOutgoingPhotoSequence';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each([
  { label: 'one photo', outcome: 'confirmed', previews: [syntheticDirectJPEG] },
  {
    label: 'two photos',
    outcome: 'confirmed',
    previews: [syntheticDirectJPEG, '/9j/C//Z'],
  },
  {
    label: 'missing file',
    outcome: 'missing',
    previews: [syntheticDirectJPEG],
  },
  {
    label: 'lost acknowledgement',
    outcome: 'lost-ack',
    previews: [syntheticDirectJPEG],
  },
] as const)(
  'History verifies the exact committed photo group before and after a fresh store attach ($label)',
  async ({ outcome, previews }) => {
    const motion = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    type Native = NonNullable<ReturnType<typeof conversationExecutionNative>>;
    const phaseListeners = new Set<Parameters<Native['subscribe']>[0]>();
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      begin: async () => true,
      isActive: async () => true,
      protectedDataAvailable: async () => true,
      end: () => {},
      subscribe(listener) {
        phaseListeners.add(listener);
        return () => phaseListeners.delete(listener);
      },
    });
    const witness = jest
      .spyOn(nativeProtection, 'createNativeProtectedDataWitness')
      .mockReturnValue({
        isForeground: () => AppState.currentState === 'active',
        readAvailability: async () => true,
        confirmAvailable: async () => true,
        subscribeToLoss: () => () => {},
      });
    let finishStorage: (() => void) | undefined;
    let replyId: string | undefined;
    let storedReply: string | undefined;
    const save = jest.fn(async (reply: string) => {
      await new Promise<void>(resolve => {
        finishStorage = resolve;
      });
      replyId = reply;
      if (outcome !== 'missing') storedReply = reply;
      return outcome === 'confirmed' ? true : null;
    });
    const files = {
      save,
      read: jest.fn(async (reply: string) =>
        reply === storedReply ? [...previews] : undefined,
      ),
      reconcile: jest.fn(async () => {}),
    };
    let local!: ReturnType<typeof storedPhotos.createConversationStoredPhotos>;
    const f = await directPhotoComposerFixture({
      hold: true,
      withWorkspace: true,
      storeDirectPhoto: (...args) => local.store(...args),
    });
    jest.mocked(ports.pick).mockResolvedValue([...previews]);
    jest.mocked(ports.grant).mockResolvedValue({
      current: () => true,
      subscribe: () => () => {},
      retainAuthoredCaption: true,
    });
    local = storedPhotos.createConversationStoredPhotos(
      async () => f.storage,
      () => files,
    );
    const view = await render(f.view);
    const useSessions = jest.spyOn(sessions, 'useConversationSessions');
    const read = jest
      .spyOn(storedPhotos, 'readStoredConversationPhoto')
      .mockImplementation(local.read);
    let cold: ReturnType<typeof createConversationSessions> | undefined;
    let warmReopen: Awaited<ReturnType<typeof render>> | undefined;
    let reopened: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        'Synthetic owned attachment caption',
      );
      await fireEvent(
        screen.getByTestId('rag-conversation-send'),
        'composerPress',
      );
      await waitFor(() => expect(f.start).toHaveBeenCalledTimes(1));
      const registration = jest.mocked(ports.grant).mock.calls.length;
      const originalId = f.store.getSnapshot().activeId;
      useSessions.mockReturnValue(f.store);
      const source = jest.fn();
      const history = () => (
        <ConversationReadOnlyRoute
          isEntryCurrent={() => true}
          navigationRouteKey="current-conversation"
          ownsConversationPresentation={() => true}
          onBack={jest.fn()}
          onOpenSource={source}
          services={{} as AiFeatureServices}
        />
      );
      await view.rerender(history());
      expect(screen.queryByTestId('rag-conversation-input')).toBeNull();
      expect(screen.queryByTestId('rag-conversation-send')).toBeNull();
      expect(
        screen.getByText('Synthetic owned attachment caption'),
      ).toBeVisible();
      await waitFor(() =>
        expectOutgoingPhotoSequence(
          'Synthetic owned attachment caption',
          previews,
        ),
      );
      await fireEvent.press(
        screen.getAllByRole('button', {
          name: '첨부 사진 전체 화면으로 보기',
        })[0]!,
      );
      expect(
        await screen.findByTestId('conversation-photo-viewer'),
      ).toBeVisible();
      await act(() => f.completePhoto());
      expect(await screen.findByText('합성 이미지 설명')).toBeTruthy();
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      expect(read).not.toHaveBeenCalled();
      await act(async () => finishStorage?.());
      const expectResult = async () => {
        await waitFor(() =>
          expect(read).toHaveBeenCalledWith(
            { id: 'selected', version: 0 },
            replyId,
            expect.any(Function),
          ),
        );
        expect(await screen.findByText('합성 이미지 설명')).toBeTruthy();
        expect(
          screen.getByText('Synthetic owned attachment caption'),
        ).toBeTruthy();
        if (outcome === 'missing') {
          expect(
            screen.queryByTestId('conversation-sent-photo-image'),
          ).toBeNull();
        } else {
          await waitFor(() =>
            expectOutgoingPhotoSequence(
              'Synthetic owned attachment caption',
              previews,
            ),
          );
        }
      };
      await expectResult();
      const authored = f
        .session()
        .currentDisplayMessages?.find(
          message =>
            message.directPhotoTurnId === replyId && message.role === 'user',
        );
      expect(authored?.directPhotoStorageSettled).toBe(
        outcome === 'confirmed' ? true : undefined,
      );
      expect(authored?.directPhotoStorageUnconfirmed).toBe(
        outcome === 'confirmed' ? undefined : true,
      );
      expect(
        await f.storage.ownsStoredPhotoReply('selected', 0, replyId!),
      ).toBe(true);
      await view.unmount();
      read.mockClear();
      warmReopen = await render(history());
      await expectResult();
      expect(read).toHaveBeenCalledTimes(1);
      await act(async () => {
        for (const listener of phaseListeners) listener({ kind: 'foreground' });
      });
      await act(async () => {
        for (const listener of phaseListeners)
          listener({ kind: 'protectedData', available: true });
      });
      expect(read).toHaveBeenCalledTimes(1);
      await warmReopen.unmount();
      read.mockClear();
      cold = createConversationSessions(f.createOptions());
      await cold.attachExisting('selected', 0, '2026-10-05T00:00:00.000Z');
      useSessions.mockReturnValue(cold);
      reopened = await render(history());
      await expectResult();
      expect(f.start).toHaveBeenCalledTimes(1);
      expect(f.ordinary).not.toHaveBeenCalled();
      expect(ports.grant).toHaveBeenCalledTimes(registration);
      expect(f.store.getSnapshot().activeId).toBe(originalId);
      expect(source).not.toHaveBeenCalled();
    } finally {
      finishStorage?.();
      await reopened?.unmount();
      await warmReopen?.unmount();
      cold?.dispose();
      await view.unmount();
      read.mockRestore();
      witness.mockRestore();
      useSessions.mockRestore();
      f.close();
      AppState.currentState = phase;
      motion.mockRestore();
    }
  },
);
