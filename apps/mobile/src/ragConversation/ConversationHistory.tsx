import RestoreIndicator from './ConversationRestoreIndicator';
import * as scrollEvents from './conversationHistoryScrollEvents';
import { useConversationReadingPosition } from './useConversationReadingPosition';
import { useConversationTranscriptWindow } from './useConversationTranscriptWindow';
import { conversationHistoryError } from './conversationHistoryError';
import { useConversationJumpToLatest } from './useConversationJumpToLatest';
import { HostedConversationJumpToLatest } from './HostedConversationJumpToLatest';
import { useFloatingComposerInset } from './FloatingComposerSurface';
import { followConversationLatest } from './followConversationLatest';
import { useSeparatedConversationActivity } from './ConversationWorkspaceContext';
import { useOwnedColdPhotoTranscript } from './ownedColdPhotoDisplay';
import { useEffect, useRef, type ComponentRef } from 'react';
import { ScrollView, View } from 'react-native';
import { styles } from './ConversationScreen.styles';
import { ConversationTranscriptMessages } from './ConversationTranscriptMessages';
import { ConversationHistoryStatus } from './ConversationHistoryStatus';
import { useReplyScroll } from './useReplyScroll';
import { useConversationScrollGeometry } from './useConversationScrollGeometry';
import { useConversationHistoryPresentation } from './conversationHistoryActivity';
import { useTranscriptEdgeScroll } from './useConversationOwnedEdgeScroll';
export function ConversationHistory(
  props: import('./ConversationHistoryProps').ConversationHistoryProps,
) {
  const {
    messages,
    savedHistoryDisplay,
    voiceEndCards,
    steeringInstructions,
    pendingMessage,
    error,
    onOpenSource,
    onContinueCold,
    coldResumeBusy,
    onLinkError,
    bottomInset = 0,
    header,
    beforeMessages,
    footer,
    entryChoices,
    compact = false,
    unsavedCount = 0,
    retryingSave = false,
    onRetrySave,
    restoring = false,
    restoringHistory = false,
    restoreFailed = false,
    onRetryRestore,
    sessionId,
    historyHasMore,
    historyLoading,
    historyLoadFailed,
    onLoadOlderHistory,
    toolSourceSessionId,
    resolveToolSource,
    resolveColdToolSource,
    renderVisitQuestions,
    replyFocus,
    requestSessionId,
    requestActivity,
  } = props;
  const composerInset = useFloatingComposerInset();
  const edge = useTranscriptEdgeScroll(bottomInset, compact, props);
  const separatedActivity = useSeparatedConversationActivity();
  const historyView = useRef<ComponentRef<typeof ScrollView>>(null);
  const followsBottom = useRef(true);
  const userScrolling = useRef(false);
  const viewportHeight = useRef(0);
  const messageEnd = useRef<number | null>(null);
  const { scrollGeometry, expectedOffset } = useConversationScrollGeometry();
  const jumpControl = useConversationJumpToLatest({
    sessionId,
    replyFocusGeneration: replyFocus?.generation,
    compact,
    composerInset,
    messageEnd,
    followsBottom,
    userScrolling,
    expectedOffset,
    scrollGeometry,
    historyView,
  });
  const replyScroll = useReplyScroll({
    history: historyView,
    focus: replyFocus,
    followsBottom,
    expectedOffset,
  });
  const { visibleMessages, showActivityBubble } =
    useConversationHistoryPresentation({
      saved: savedHistoryDisplay,
      previousDisplayOwner: props.previousDisplayOwner,
      messages,
      pendingMessage,
      requestSessionId,
      requestActivity,
      separatedActivity,
      ...{ sessionId, steeringInstructions },
      followsBottom,
      expectedOffset,
    });
  const reading = useConversationReadingPosition({
    sessionId: toolSourceSessionId,
    messages: visibleMessages,
    blocked: restoring || restoreFailed,
    hasMore: historyHasMore,
    loading: historyLoading,
    failed: historyLoadFailed,
    focused: Boolean(replyFocus?.canReveal()),
    history: historyView,
    followsBottom,
    expectedOffset,
    geometry: scrollGeometry,
  });
  const transcript = useOwnedColdPhotoTranscript(
    visibleMessages,
    separatedActivity,
    sessionId,
  );
  const window = useConversationTranscriptWindow({
    hasMore: historyHasMore,
    loading: historyLoading,
    failed: historyLoadFailed,
    loadOlder: onLoadOlderHistory,
    messages: transcript,
    sessionId,
    focusId: replyFocus?.canReveal() ? replyFocus.messageId : reading.targetId,
    focusGeneration: replyFocus?.generation,
    firstRowInset: styles.container.paddingTop,
    history: historyView,
    followsBottom,
    expectedOffset,
    geometry: scrollGeometry,
  });
  const followLatest = (contentHeight?: number) =>
    !(reading.pending || userScrolling.current /* drag owns offset */) &&
    followConversationLatest({
      hasMessages: visibleMessages.length + (voiceEndCards?.length ?? 0) > 0,
      compact,
      focused: Boolean(replyFocus),
      followsBottom,
      messageEnd,
      viewportHeight,
      bottomInset: composerInset,
      expectedOffset,
      historyView,
      scrollGeometry,
      contentHeight,
    });
  const wasRestoringPosition = useRef(reading.pending);
  useEffect(() => {
    if (wasRestoringPosition.current && reading.readyToFollow) followLatest();
    wasRestoringPosition.current = reading.pending;
  });
  return (
    <View style={styles.history} {...edge.hostProps}>
      <ScrollView
        ref={historyView}
        {...edge.scrollProps}
        keyboardShouldPersistTaps="handled"
        {...scrollEvents.conversationHistoryScrollEvents({
          reading,
          viewportHeight,
          followLatest,
          jumpControl,
          window,
          userScrolling,
          expectedOffset,
          followsBottom,
        })}
        scrollEventThrottle={16}
        testID="rag-conversation-history"
      >
        {header}
        {beforeMessages}
        {window.control}
        <View
          style={styles.container}
          testID="conversation-message-container"
          onLayout={event => {
            replyScroll.container(event.nativeEvent.layout.y);
            reading.container(event.nativeEvent.layout.y);
          }}
        >
          <RestoreIndicator {...{ restoringHistory, restoreFailed }} />
          <ConversationTranscriptMessages
            onReadingLayout={reading.row}
            messages={window.messages}
            voiceEndCards={voiceEndCards}
            {...{ sessionId, availableMessages: visibleMessages }}
            showPendingBubble={showActivityBubble}
            entryChoices={entryChoices}
            anchorId={window.anchorId}
            onAnchorLayout={window.onAnchorLayout}
            pendingId={pendingMessage?.id}
            instructions={steeringInstructions}
            replyFocus={replyFocus}
            onLayout={replyScroll.message}
            messageProps={{
              onContinueCold,
              coldResumeBusy,
              resolveColdToolSource,
              showToolActivity: false,
              onOpenSource,
              onLinkError,
              ...{ compact, copyingAllowed: !restoring && !restoreFailed },
              toolSourceSessionId,
              resolveToolSource,
              renderVisitQuestions,
            }}
          />
          <ConversationHistoryStatus
            error={conversationHistoryError(
              error,
              visibleMessages,
              separatedActivity,
            )}
            {...{
              unsavedCount,
              retryingSave,
              onRetrySave,
              restoreFailed,
              onRetryRestore,
            }}
          />
        </View>
        <View
          collapsable={false}
          onLayout={scrollEvents.tailLayout(
            messageEnd,
            jumpControl.refresh,
            compact ? followLatest : undefined,
          )}
          testID="rag-conversation-message-end"
        />
        {footer}
      </ScrollView>
      <HostedConversationJumpToLatest
        key={sessionId}
        sessionId={sessionId}
        visible={jumpControl.away}
        onPress={() => {
          reading.cancel();
          window.cancelAnchor();
          jumpControl.jump();
          reading.save({ bottom: true });
        }}
      />
    </View>
  );
}
