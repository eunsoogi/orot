import { verifiedConversationA2UI } from './conversationA2UISelection';
import { ConversationTimelineMark } from './ConversationTimelineMark';
import { EarlierInterruptedRequest } from './EarlierInterruptedRequest';
import { startsLiveTurns } from './joinedHistoryTranscript';
import { conversationFocusTurnId } from './conversationReadingAnchor';
import { ConversationChoiceBoundary } from './ConversationQuickChoices';
import { ConversationVoiceEndMarker } from './ConversationVoiceEndMarker';
import { conversationVoiceEndPlacement } from './conversationVoiceEndPlacement';
import { ConversationActivityBubble } from './ConversationActivityBubble';
import { ConversationTranscriptEntranceScope } from './ConversationTranscriptEntranceScope';
import { conversationBubbleKey } from './conversationBubbleEntrances';
import { ConversationMessageReceipt } from './ConversationMessageReceipt';
import { ConversationAnswerTimestamp } from './ConversationAnswerTimestamp';
import { conversationFixtureTimestampId } from './conversationMessageTimestamp';
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useState,
} from 'react';
import { View } from 'react-native';
import { styles } from './ConversationScreen.styles';
import {
  ConversationMessage,
  type DisplayMessage,
} from './ConversationMessage';
import { ReplyMessageContainer } from './ReplyMessageContainer';
import { ConversationSteeringMessages } from './ConversationSteeringMessages';
import type { ConversationHistoryProps } from './ConversationHistoryProps';

/** Receipts belong to their response, never to whichever turn happens to be last later. */
export function ConversationTranscriptMessages({
  messages,
  availableMessages = messages,
  voiceEndCards,
  sessionId,
  showPendingBubble,
  entryChoices,
  pendingId,
  instructions,
  replyFocus,
  onLayout,
  messageProps,
  anchorId,
  onAnchorLayout,
  onReadingLayout,
}: {
  readonly onReadingLayout?: (id: number, y: number, height: number) => void;
  readonly entryChoices?: ReactNode;
  readonly messages: readonly DisplayMessage[];
  readonly availableMessages?: readonly DisplayMessage[];
  readonly voiceEndCards?: ConversationHistoryProps['voiceEndCards'];
  readonly sessionId?: number;
  readonly showPendingBubble?: boolean;
  readonly anchorId?: number;
  readonly onAnchorLayout?: (y: number) => void;
  readonly pendingId?: number;
  readonly instructions: ConversationHistoryProps['steeringInstructions'];
  readonly replyFocus: ConversationHistoryProps['replyFocus'];
  readonly onLayout: ComponentProps<typeof ReplyMessageContainer>['onLayout'];
  readonly messageProps: Omit<
    ComponentProps<typeof ConversationMessage>,
    'message' | 'copyScope' | 'verifiedA2UI'
  > & { readonly copyingAllowed?: boolean };
}) {
  // One shared clock refreshes every visible row as messages cross 24 hours.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const { copyingAllowed, ...renderMessage } = messageProps;
  const target =
    pendingId === undefined
      ? undefined
      : messages.find(message => message.id === pendingId);
  const firstLive = messages.findIndex(message => !message.restoredHistory);
  const placement = conversationVoiceEndPlacement(messages, voiceEndCards);
  const markerRows = (before: number | null, side: 'restored' | 'current') =>
    placement
      ?.get(before)
      ?.[side].map(card => (
        <ConversationVoiceEndMarker
          key={JSON.stringify([card.id, card.revision])}
          task={card.task}
          readObserved={card.observedQuote}
        />
      ));
  // Keep the same keyed choice block across first live append and older prepends.
  // Restored and current markers may share a slot, but not a side of the divider.
  const choices =
    entryChoices == null ? null : (
      <ConversationChoiceBoundary.Provider
        key="conversation-entry-choices"
        // The divider of the new session already says where it begins.
        value={Boolean(
          !messages.some(startsLiveTurns) &&
          ((availableMessages ?? messages)[0]?.restoredHistory ||
            voiceEndCards?.some(card => card.liveAfterMessageId === undefined)),
        )}
      >
        {entryChoices}
      </ConversationChoiceBoundary.Provider>
    );
  const rows: ReactNode[] = [];
  messages.forEach((message, position) => {
    rows.push(...(markerRows(message.id, 'restored') ?? []));
    if (choices && position === firstLive) rows.push(choices);
    rows.push(...(markerRows(message.id, 'current') ?? []));
    const ownInstructions =
      message === target ? instructions : message.steeringInstructions;
    const restored =
      message.id <= 0 || (message !== target && message.restoredHistory);
    const bubbleRows = (receipts: typeof instructions) =>
      receipts?.length ? (
        <ConversationSteeringMessages
          instructions={receipts}
          restored={restored}
        />
      ) : null;
    const reviewedOpening =
      message.initialResponse && message.initialResponse.source !== 'receipt';
    // A reviewed opening can be the entire predecessor; no superseded stream
    // text needs to exist before the applied instruction owns the successor.
    const afterBoundary =
      message.previousOutputs?.length || reviewedOpening
        ? (ownInstructions?.reduce(
            (index, row, current) =>
              row.status === 'applied' ? current + 1 : index,
            0,
          ) ?? 0)
        : 0;
    const before = message.streaming
      ? ownInstructions?.slice(0, afterBoundary)
      : ownInstructions;
    const after = message.streaming
      ? ownInstructions?.slice(afterBoundary)
      : undefined;
    const draw = (shown: DisplayMessage) => (
      <ConversationMessage
        message={shown}
        copyScope={
          sessionId === undefined
            ? undefined
            : { sessionId, allowed: copyingAllowed === true }
        }
        beforeAnswer={bubbleRows(before)}
        {...renderMessage}
        verifiedA2UI={verifiedConversationA2UI(shown)}
      />
    );
    // The read-only route offers no action, so it only draws the request.
    const bubble = message.timelineMark ? (
      <ConversationTimelineMark mark={message.timelineMark} />
    ) : message.earlierRequest && renderMessage.onContinueCold ? (
      <EarlierInterruptedRequest
        message={message}
        request={message.earlierRequest}
        busy={renderMessage.coldResumeBusy}
        render={draw}
      />
    ) : (
      draw(message)
    );
    const focused = Boolean(
      replyFocus && conversationFocusTurnId(message) === replyFocus.messageId,
    );
    // The saved reading position belongs to the current conversation.
    const onFrame =
      onReadingLayout && !message.earlierConversation && !message.timelineMark
        ? (y: number, height: number) => onReadingLayout(message.id, y, height)
        : undefined;
    rows.push(
      <ReplyMessageContainer
        key={`${message.id}:${replyFocus && focused ? `focus-${replyFocus.generation}` : 'ordinary'}`}
        readingId={onFrame && message.id}
        focused={focused}
        onLayout={onLayout}
        onFrame={onFrame}
        onPosition={message.id === anchorId ? onAnchorLayout : undefined}
      >
        {message.role === 'assistant' ? (
          <View
            style={styles.assistantBubbleSequence}
            testID="conversation-assistant-steering-sequence"
          >
            {bubble}
            {bubbleRows(after)}
          </View>
        ) : (
          <>
            {bubble}
            {bubbleRows(after)}
          </>
        )}
        {message.role === 'user' ? (
          <ConversationMessageReceipt
            testID={conversationFixtureTimestampId(
              'conversation-message-receipt',
              message.id,
            )}
            now={now}
            delivery={message.delivery}
            pending={message.deliveryPending}
            localChoicePending={message.localChoicePending}
          />
        ) : (
          <ConversationAnswerTimestamp
            testID={conversationFixtureTimestampId(
              'conversation-answer-timestamp',
              message.id,
            )}
            timestamp={message.answerCreatedAt}
            now={now}
          />
        )}
      </ReplyMessageContainer>,
    );
  });
  rows.push(...(markerRows(null, 'restored') ?? []));
  if (choices && firstLive < 0) rows.push(choices);
  rows.push(...(markerRows(null, 'current') ?? []));
  return (
    <ConversationTranscriptEntranceScope
      availableMessages={availableMessages}
      instructions={instructions}
      pendingId={pendingId}
      showPendingBubble={showPendingBubble}
      presentation={messageProps}
      sessionId={sessionId}
    >
      {rows}
      {!target && pendingId !== undefined ? (
        <ConversationSteeringMessages
          instructions={instructions}
          restored={pendingId <= 0}
        />
      ) : null}
      {showPendingBubble ? (
        <ConversationActivityBubble
          entranceKey={
            pendingId === undefined || pendingId <= 0
              ? undefined
              : conversationBubbleKey('pending', pendingId)
          }
        />
      ) : null}
    </ConversationTranscriptEntranceScope>
  );
}
