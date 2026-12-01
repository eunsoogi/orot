import { AppState } from 'react-native';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { DirectPhotoPresentationScope } from '../DirectPhotoPresentationScope';
import type { DisplayMessage } from '../conversationDisplayMessage';
import {
  OwnedColdPhotoDisplayContext,
  useOwnedColdPhotoTranscript,
  type OwnedColdPhotoDisplay,
} from '../ownedColdPhotoDisplay';

const sessionId = 1;

function ColdRows({ rows }: { rows: readonly DisplayMessage[] }) {
  const messages = useOwnedColdPhotoTranscript(rows, false, sessionId);
  return (
    <ConversationTranscriptMessages
      messages={messages}
      sessionId={sessionId}
      instructions={undefined}
      replyFocus={undefined}
      onLayout={jest.fn()}
      messageProps={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
    />
  );
}
export function protectedColdPhotoFixture(
  owner: OwnedColdPhotoDisplay | undefined,
  rows: readonly DisplayMessage[],
) {
  return (
    <OwnedColdPhotoDisplayContext.Provider value={owner}>
      <DirectPhotoPresentationScope sessionId={sessionId} available>
        <ColdRows rows={rows} />
      </DirectPhotoPresentationScope>
    </OwnedColdPhotoDisplayContext.Provider>
  );
}

export function mockProtectedColdPhotoExecution() {
  let protectedNow = true;
  const listeners = new Set<(e: ConversationExecutionEvent) => void>();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => protectedNow,
    begin: async () => true,
    end: jest.fn(),
    work: jest.fn(),
    isActive: async () => true,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  const emit = (event: ConversationExecutionEvent) => {
    for (const listener of listeners) listener(event);
  };
  return {
    emit,
    lock() {
      protectedNow = false;
      emit({ kind: 'protectedData', available: false });
    },
  };
}
