import RestoreIndicator from './ConversationRestoreIndicator';
import * as scrollEvents from './conversationHistoryScrollEvents';
import { useConversationReadingPosition } from './useConversationReadingPosition';
import { useConversationTranscriptWindow } from './useConversationTranscriptWindow';
import { conversationHistoryError } from './conversationHistoryError';
import { useConversationJumpToLatest } from './useConversationJumpToLatest';
import { HostedConversationJumpToLatest } from './HostedConversationJumpToLatest';
import { useFloatingComposerInset } from './FloatingComposerSurface';
import { useConversationLatestPlacement } from './useConversationLatestPlacement';
import { useSeparatedConversationActivity } from './ConversationWorkspaceContext';
import { projectTranscript } from './conversationBubblePaint';
import { useRef, type ComponentRef } from 'react';
import { ScrollView, View, type LayoutChangeEvent } from 'react-native';
import { styles } from './ConversationScreen.styles';
import { ConversationTranscriptMessages } from './ConversationTranscriptMessages';
import { ConversationHistoryStatus } from './ConversationHistoryStatus';
import { useReplyScroll } from './useReplyScroll';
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
    toolSourceSessionId,
    resolveToolSource,
    resolveColdToolSource,
    renderVisitQuestions,
    replyFocus,
  } = props;
  const composerInset = useFloatingComposerInset();
  const edge = useTranscriptEdgeScroll(bottomInset, compact, props);
  const separatedActivity = useSeparatedConversationActivity();
  const { canApplyGeometry, guard } = scrollEvents.conversationViewportGuard(
    props.ownsViewport,
  );
  const historyView = useRef<ComponentRef<typeof ScrollView>>(null);
  const followsBottom = useRef(true);
  const userScrolling = useRef(false);
  const viewportHeight = useRef(0);
  const messageEnd = useRef<number | null>(null);
  const scrollGeometry = useRef<{
    height: number;
    contentHeight: number;
    offset: number;
  } | null>(null);
  const expectedOffset = useRef<number | null>(null);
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
      joined: props.joinedHistory,
      messages,
      pendingMessage,
      requestSessionId: props.requestSessionId,
      requestActivity: props.requestActivity,
      separatedActivity,
      ...{ sessionId, steeringInstructions },
      followsBottom,
      expectedOffset,
    });
  const reading = useConversationReadingPosition({
    sessionId: toolSourceSessionId,
    messages: visibleMessages,
    blocked: (restoring && !props.readingPositionSuspended) || restoreFailed,
    suspended: props.readingPositionSuspended,
    ownsViewport: props.ownsViewport,
    hasMore: historyHasMore,
    loading: historyLoading,
    failed: historyLoadFailed,
    focused: Boolean(replyFocus?.canReveal()),
    history: historyView,
    followsBottom,
    expectedOffset,
    geometry: scrollGeometry,
  });
  const transcript = projectTranscript(visibleMessages, separatedActivity);
  const window = useConversationTranscriptWindow({
    hasMore: historyHasMore,
    loading: historyLoading,
    failed: historyLoadFailed,
    loadOlder: props.onLoadOlderHistory,
    messages: transcript,
    ...{ sessionId, footerCardIds: props.footerCardIds, voiceEndCards },
    focusId: replyFocus?.canReveal() ? replyFocus.messageId : undefined,
    readingTargetId: reading.targetId,
    focusGeneration: replyFocus?.generation,
    firstRowInset: styles.container.paddingTop,
    history: historyView,
    followsBottom,
    expectedOffset,
    geometry: scrollGeometry,
  });
  const { followLatest, cancelInitialPlacement } =
    useConversationLatestPlacement({
      canApplyGeometry,
      initialOnly: props.latestPlacement === 'initial-only',
      sessionId,
      reading,
      userScrolling,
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
    });
  return (
    <View style={styles.history} {...edge.hostProps}>
      <ScrollView
        ref={historyView}
        {...edge.scrollProps}
        keyboardShouldPersistTaps="handled"
        {...scrollEvents.conversationHistoryScrollEvents({
          reading,
          canApplyGeometry,
          viewportHeight,
          followLatest,
          cancelInitialPlacement,
          jumpControl,
          window,
          userScrolling,
          expectedOffset,
        })}
        scrollEventThrottle={16}
        testID="rag-conversation-history"
      >
        {props.header}
        {props.beforeMessages}
        {window.control}
        <View
          style={styles.container}
          testID="conversation-message-container"
          onLayout={guard((event: LayoutChangeEvent) => {
            replyScroll.container(event.nativeEvent.layout.y);
            reading.container(event.nativeEvent.layout.y);
          })}
        >
          <RestoreIndicator {...{ restoringHistory, restoreFailed }} />
          <ConversationTranscriptMessages
            onReadingLayout={guard(reading.row)}
            messages={window.messages}
            voiceEndCards={voiceEndCards}
            {...{ sessionId, availableMessages: visibleMessages }}
            showPendingBubble={showActivityBubble}
            entryChoices={props.entryChoices}
            anchorId={window.anchorId}
            onAnchorLayout={guard(window.onAnchorLayout)}
            pendingId={pendingMessage?.id}
            instructions={steeringInstructions}
            replyFocus={replyFocus}
            onLayout={guard(replyScroll.message)}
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
          onLayout={scrollEvents.tailLayout({
            messageEnd,
            guard,
            jumpControl,
            followLatest: compact ? followLatest : undefined,
          })}
          testID="rag-conversation-message-end"
        />
        {replyScroll.footer(props.footer)}
      </ScrollView>
      <HostedConversationJumpToLatest
        key={sessionId}
        sessionId={sessionId}
        visible={jumpControl.away}
        onPress={guard(() => {
          cancelInitialPlacement();
          reading.cancel();
          window.cancelAnchor();
          jumpControl.jump();
          reading.save({ bottom: true });
        })}
      />
    </View>
  );
}
