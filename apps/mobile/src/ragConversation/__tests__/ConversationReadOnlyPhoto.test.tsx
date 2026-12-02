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
import type { StoreDirectPhoto } from '../conversationStoredPhotos';
import * as sessions from '../ConversationSessionsContext';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { conversationExecutionNative } from '../conversationExecutionNative';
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

test('History displays the already admitted image attachment without admitting another send', async () => {
  const motion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => true,
    isActive: async () => true,
    protectedDataAvailable: async () => true,
    end: () => {},
    subscribe: () => () => {},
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
  let storedReply: string | undefined;
  const storeDirectPhoto = jest.fn(
    async (...[_lease, reply, _images, owns]: Parameters<StoreDirectPhoto>) => {
      expect(owns()).toBe(true);
      await new Promise<void>(resolve => {
        finishStorage = resolve;
      });
      storedReply = reply;
    },
  );
  const f = await directPhotoComposerFixture({
    hold: true,
    withWorkspace: true,
    storeDirectPhoto,
  });
  const view = await render(f.view);
  const useSessions = jest.spyOn(sessions, 'useConversationSessions');
  const read = jest
    .spyOn(storedPhotos, 'readStoredConversationPhoto')
    .mockImplementation(async (lease, reply, current) =>
      reply === storedReply &&
      current() &&
      (await f.storage.ownsStoredPhotoReply(lease.id, lease.version, reply))
        ? [syntheticDirectJPEG]
        : undefined,
    );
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
    await view.rerender(
      <ConversationReadOnlyRoute
        isEntryCurrent={() => true}
        navigationRouteKey="current-conversation"
        ownsConversationPresentation={() => true}
        onBack={jest.fn()}
        onOpenSource={source}
        services={{} as AiFeatureServices}
      />,
    );
    expect(screen.queryByTestId('rag-conversation-input')).toBeNull();
    expect(screen.queryByTestId('rag-conversation-send')).toBeNull();
    expect(
      screen.getByText('Synthetic owned attachment caption'),
    ).toBeVisible();
    expect(
      await screen.findByTestId('conversation-sent-photo-image'),
    ).toBeVisible();
    await fireEvent.press(
      screen.getByRole('button', { name: '첨부 사진 전체 화면으로 보기' }),
    );
    expect(
      await screen.findByTestId('conversation-photo-viewer'),
    ).toBeVisible();
    await act(() => f.completePhoto());
    expect(await screen.findByText('합성 이미지 설명')).toBeTruthy();
    await waitFor(() => expect(storeDirectPhoto).toHaveBeenCalledTimes(1));
    expect(read).not.toHaveBeenCalled();
    await act(async () => finishStorage?.());
    await waitFor(() =>
      expect(read).toHaveBeenCalledWith(
        { id: 'selected', version: 0 },
        storedReply,
        expect.any(Function),
      ),
    );
    expect(screen.getByTestId('conversation-sent-photo-image')).toHaveProp(
      'source',
      { uri: 'data:image/jpeg;base64,' + syntheticDirectJPEG },
    );
    expect(f.start).toHaveBeenCalledTimes(1);
    expect(f.ordinary).not.toHaveBeenCalled();
    expect(ports.grant).toHaveBeenCalledTimes(registration);
    expect(f.store.getSnapshot().activeId).toBe(originalId);
    expect(source).not.toHaveBeenCalled();
  } finally {
    finishStorage?.();
    await view.unmount();
    read.mockRestore();
    witness.mockRestore();
    useSessions.mockRestore();
    f.close();
    AppState.currentState = phase;
    motion.mockRestore();
  }
});
