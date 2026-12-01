import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { DirectPhotoPresentationScope } from '../DirectPhotoPresentationScope';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import {
  OwnedColdPhotoDisplayContext,
  useOwnedColdPhotoTranscript,
  type OwnedColdPhotoDisplay,
} from '../ownedColdPhotoDisplay';

export const image =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAIABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAcI/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCMtmAD/9k=';
export const id = 'photo-reply:0123456789abcdef0123456789abcdef';
const createdAt = '2026-11-26T03:00:00.000Z';
export const imageID = 'conversation-sent-photo-image';
export const openerID = 'conversation-sent-photo-open';
const rows = savedHistoryTranscript(
  [
    {
      questionId: -1,
      answerId: -2,
      row: {
        kind: 'answer',
        id,
        createdAt,
        directPhoto: true,
        question: '',
        answer: 'Synthetic reply',
      },
    },
  ],
  [],
);

const captionRows = rows.map(row =>
  row.role === 'user' ? { ...row, content: 'Synthetic authored caption' } : row,
);
function Transcript({
  sessionId,
  caption = false,
}: {
  sessionId: number;
  caption?: boolean;
}) {
  const transcript = useOwnedColdPhotoTranscript(
    caption ? captionRows : rows,
    false,
    sessionId,
  );
  return (
    <ConversationTranscriptMessages
      messages={transcript}
      sessionId={sessionId}
      instructions={undefined}
      replyFocus={undefined}
      onLayout={jest.fn()}
      messageProps={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
    />
  );
}
export function draw(
  owner?: OwnedColdPhotoDisplay,
  sessionId = 1,
  caption = false,
  available = true,
  routeCurrent?: () => boolean,
  nativeColdRoute = false,
) {
  return (
    <OwnedColdPhotoDisplayContext.Provider value={owner}>
      <DirectPhotoPresentationScope
        sessionId={sessionId}
        available={available}
        routeCurrent={routeCurrent}
        nativeColdRoute={nativeColdRoute}
      >
        <Transcript sessionId={sessionId} caption={caption} />
      </DirectPhotoPresentationScope>
    </OwnedColdPhotoDisplayContext.Provider>
  );
}
export function fixture() {
  const stop = new AbortController();
  const generation = {};
  const accepted = { photoReplyId: id, generation, jpegs: [image] };
  const read = jest
    .fn<
      ReturnType<OwnedColdPhotoDisplay['read']>,
      Parameters<OwnedColdPhotoDisplay['read']>
    >()
    .mockResolvedValue(accepted);
  const owner: OwnedColdPhotoDisplay = {
    sessionId: 1,
    signal: stop.signal,
    generation,
    admits: candidate => candidate === id,
    current: () => true,
    read,
  };
  return { stop, read, owner, accepted };
}
