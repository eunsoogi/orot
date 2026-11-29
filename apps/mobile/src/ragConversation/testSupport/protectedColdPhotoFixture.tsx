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
