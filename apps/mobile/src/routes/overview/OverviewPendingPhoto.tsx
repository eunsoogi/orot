import { View } from 'react-native';
import { ConversationMessage } from '../../ragConversation/ConversationMessage';
import { ConversationMessageReceipt } from '../../ragConversation/ConversationMessageReceipt';
import { useDirectPhotoPresentation } from '../../ragConversation/DirectPhotoPresentationScope';
import { sentPhotoPreview } from '../../ragConversation/conversationBubblePaint';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import { presentDirectPhotos } from '../../ragConversation/directPhotoPresentation';

const ignoreSource = () => {};

/** The caption and receipt paint only while the same request provides owned pixels. */
export function OverviewPendingPhoto({
  sessionId,
  message,
}: {
  readonly sessionId: number;
  readonly message: DisplayMessage;
}) {
  const previews = useDirectPhotoPresentation();
  const [outgoing] = presentDirectPhotos([message], previews, sessionId);
  if (!outgoing || !sentPhotoPreview(outgoing)) return null;
  return (
    <View>
      <ConversationMessage
        message={outgoing}
        onOpenSource={ignoreSource}
        onLinkError={ignoreSource}
        showCitations={false}
        showToolActivity={false}
      />
      <ConversationMessageReceipt
        delivery={outgoing.delivery}
        pending={outgoing.deliveryPending}
      />
    </View>
  );
}
