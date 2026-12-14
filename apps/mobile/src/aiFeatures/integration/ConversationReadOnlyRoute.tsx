import { Fragment, useCallback, useMemo, useState } from 'react';
import { useColorScheme, View } from 'react-native';
import { QuestionCard } from '../../nextVisitQuestions/QuestionCard';
import { VisitQuestionTemplate } from '../../nextVisitQuestions/VisitQuestionTemplate';
import { ArchivedConversationVisitQuestions } from '../../ragConversation/ArchivedConversationVisitQuestions';
import { ConversationHistory } from '../../ragConversation/ConversationHistory';
import { ConversationSavedOutputActions } from '../../ragConversation/ConversationHistoryHeader';
import { ConversationQuickChoices } from '../../ragConversation/ConversationQuickChoices';
import { ConversationWorkspace } from '../../ragConversation/ConversationWorkspace';
import { createConversationScreenHeader } from '../../ragConversation/ConversationScreenHeader';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import { conversationHistoryRecoveryProps } from '../../ragConversation/conversationHistoryRecoveryProps';
import { createConversationScreenSources } from '../../ragConversation/conversationScreenSources';
import { currentConversationMessages } from '../../ragConversation/currentConversationMessages';
import { visibleSavedHistoryDisplay } from '../../ragConversation/conversationSavedHistoryDisplay';
import { styles } from '../../ragConversation/ConversationScreen.styles';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { useConversationScreenLayout } from '../../ragConversation/useConversationScreenLayout';
import { ConversationSavedReportMessage } from './ConversationSavedReportMessage';
import { ConversationSourcePresentationScopes } from './ConversationSourcePresentationScopes';
import { createNextVisitQuestionsTheme } from './nextVisitQuestionsRoutePresentation';
import type { AiFeatureFlowScreenProps } from './AiFeatureFlowScreenTypes';
import { t } from '../../i18n';
import { useHistorySourceRetention } from './useHistorySourceRetention';

/** History is a presentation of the existing conversation owner, not a session
 * picker or a second editable conversation. Only local reads are admitted. */
export function ConversationReadOnlyRoute({
  isEntryCurrent,
  ownsConversationPresentation,
  historyBehindOwnSource,
  navigationRouteKey,
  onBack,
  onOpenSavedAnalysis,
  onOpenSource,
  services,
}: Pick<
  AiFeatureFlowScreenProps,
  | 'isEntryCurrent'
  | 'ownsConversationPresentation'
  | 'historyBehindOwnSource'
  | 'navigationRouteKey'
  | 'onBack'
  | 'onOpenSavedAnalysis'
  | 'onOpenSource'
  | 'services'
>) {
  const store = useConversationSessions();
  const snapshot = useConversationPresentationSnapshot(store, isEntryCurrent);
  const session = snapshot.sessions.find(
    item => item.id === snapshot.activeId,
  )!;
  const current = isEntryCurrent?.() ?? true;
  const canPaint = ownsConversationPresentation?.() ?? current;
  const { setContentHeight, composerLayout } = useConversationScreenLayout();
  const theme = createNextVisitQuestionsTheme(useColorScheme() === 'dark');
  const [linkErrorOwner, setLinkErrorOwner] = useState<number>();
  // The Overview root owns model selection. History observes its existing
  // attached transcript without resolving an account/catalog on navigation.
  const ownsCurrentSession = () =>
    isEntryCurrent?.() !== false && store.getSnapshot().activeId === session.id;
  const lease = store.savedReportLease(session.id);
  const { id, version } = lease ?? {};
  const retainHistory = useHistorySourceRetention(
    session,
    lease ?? undefined,
    canPaint,
    historyBehindOwnSource === true,
  );
  const photoCurrent = useCallback(() => {
    const currentLease = store.savedReportLease(session.id);
    return Boolean(
      navigationRouteKey &&
      isEntryCurrent?.() === true &&
      ownsConversationPresentation?.() === true &&
      store.getSnapshot().activeId === session.id &&
      currentLease?.id === id &&
      currentLease?.version === version,
    );
  }, [
    id,
    isEntryCurrent,
    navigationRouteKey,
    ownsConversationPresentation,
    session.id,
    store,
    version,
  ]);
  const photoOwner = useMemo(
    () =>
      id !== undefined && version !== undefined
        ? { lease: { id, version }, current: photoCurrent }
        : undefined,
    [id, photoCurrent, version],
  );
  const sources = {
    ...createConversationScreenSources(
      store,
      session.id,
      (reference, owner) => {
        if (ownsCurrentSession()) onOpenSource(reference, owner);
      },
      services.resolveToolSource,
    ),
    onLinkError: () => {
      if (ownsCurrentSession()) setLinkErrorOwner(session.id);
    },
  };
  const recovery = conversationHistoryRecoveryProps(session, store, canPaint);
  const messages = currentConversationMessages(
    session,
    canPaint || retainHistory,
  ).map(message =>
    message.retryHealthSummary
      ? { ...message, retryHealthSummary: undefined }
      : message,
  );
  return (
    <ConversationSourcePresentationScopes
      owner={isEntryCurrent}
      services={services}
    >
      <View style={styles.screen} testID="conversation-read-only-transcript">
        <View
          style={styles.content}
          testID="conversation-content-viewport"
          onLayout={event => setContentHeight(event.nativeEvent.layout.height)}
        >
          <ConversationWorkspace
            session={session}
            sourceActions={sources}
            isEntryCurrent={isEntryCurrent}
            routeKey={navigationRouteKey}
            photoPresentationAllowed={ownsConversationPresentation}
            photoOwnerKey={store.directPhotoDrafts}
            storedPhotoOwner={photoOwner}
          >
            <ConversationHistory
              {...recovery}
              savedHistoryDisplay={
                retainHistory
                  ? visibleSavedHistoryDisplay(session)
                  : recovery.savedHistoryDisplay
              }
              ownsViewport={ownsCurrentSession}
              readingPositionSuspended={retainHistory}
              {...sources}
              onLoadOlderHistory={signal =>
                !ownsCurrentSession()
                  ? Promise.resolve()
                  : store.loadOlderHistory(session.id, signal)
              }
              onRetryRestore={
                session.modelSelectionFailed
                  ? undefined
                  : () => {
                      if (ownsCurrentSession())
                        store.retryRestore(session.id).catch(() => {});
                    }
              }
              resolveColdToolSource={services.resolveColdConversationToolSource}
              previousDisplayOwner={{ store, route: isEntryCurrent }}
              sessionId={session.id}
              compact={composerLayout.compact}
              // Saved layout changes do not express an intent to follow a live reply.
              latestPlacement="initial-only"
              header={createConversationScreenHeader(
                navigationRouteKey,
                onBack,
                undefined,
              )}
              messages={messages}
              pendingMessage={session.pendingMessage}
              requestSessionId={session.id}
              requestActivity={session.requestActivity}
              steeringInstructions={session.steeringInstructions}
              error={
                linkErrorOwner === session.id
                  ? t('ragConversation.conversation.sourceOpenFailed')
                  : session.modelSelectionFailed
                    ? t('ragConversation.history.restoreFailed')
                    : ''
              }
              entryChoices={<ConversationQuickChoices restoredOnly />}
              renderVisitQuestions={message =>
                message.savedHistoryDisplayOnly &&
                message.archivedVisitBookmark ? (
                  <ArchivedConversationVisitQuestions
                    key={message.archivedVisitBookmark.key}
                    message={message}
                    sessionId={session.id}
                    store={store}
                    visible={isEntryCurrent}
                    theme={theme}
                  />
                ) : message.visitQuestions ? (
                  <VisitQuestionTemplate theme={theme}>
                    {message.visitQuestions.review.items.map(
                      ({ question }, index, items) => (
                        <QuestionCard
                          key={question.identity?.id ?? index}
                          question={question}
                          index={index}
                          count={items.length}
                          compact
                          readOnlyArchive
                          editable={false}
                          disabled
                          theme={theme}
                          onUpdate={() => {}}
                          onMove={() => {}}
                          onRemove={() => {}}
                          onOpenSource={() => {}}
                        />
                      ),
                    )}
                  </VisitQuestionTemplate>
                ) : null
              }
              footer={
                <>
                  {canPaint &&
                    services.dailyReport &&
                    session.taskCards?.map(({ task, id: cardId }) => {
                      if (task.kind !== 'daily_report' || !task.report)
                        return null;
                      const { report } = task;
                      if (
                        messages.some(
                          message =>
                            message.dailyReport?.identity.key ===
                              report.identity.key &&
                            message.dailyReport.runId === report.runId &&
                            message.dailyReport.revision === report.revision,
                        )
                      )
                        return null;
                      return (
                        <Fragment key={cardId}>
                          <ConversationSavedReportMessage
                            target={report}
                            services={services}
                            onOpenSource={sources.onOpenSource}
                          />
                        </Fragment>
                      );
                    })}
                  {canPaint &&
                  services.summaryHistory &&
                  onOpenSavedAnalysis ? (
                    <View style={styles.header}>
                      <ConversationSavedOutputActions
                        onOpenSavedAnalysis={() => {
                          if (
                            ownsCurrentSession() &&
                            ownsConversationPresentation?.() !== false
                          )
                            onOpenSavedAnalysis();
                        }}
                      />
                    </View>
                  ) : null}
                </>
              }
            />
          </ConversationWorkspace>
        </View>
      </View>
    </ConversationSourcePresentationScopes>
  );
}
