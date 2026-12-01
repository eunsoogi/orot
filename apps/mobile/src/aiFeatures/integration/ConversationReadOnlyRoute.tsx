import { Fragment, useState } from 'react';
import { useColorScheme, View } from 'react-native';
import { QuestionCard } from '../../nextVisitQuestions/QuestionCard';
import { VisitQuestionTemplate } from '../../nextVisitQuestions/VisitQuestionTemplate';
import { ArchivedConversationVisitQuestions } from '../../ragConversation/ArchivedConversationVisitQuestions';
import {
  ConversationPhotoNativeMount,
  type PhotoMountedSession,
  useConversationPhotoForeground,
} from '../../ragConversation/ConversationPhotoNativeMount';
import { capturePhotoRouteGeneration } from '../../ragConversation/conversationPhotoRouteGeneration';
import { ConversationHistory } from '../../ragConversation/ConversationHistory';
import { ConversationQuickChoices } from '../../ragConversation/ConversationQuickChoices';
import { ConversationWorkspace } from '../../ragConversation/ConversationWorkspace';
import { createConversationScreenHeader } from '../../ragConversation/ConversationScreenHeader';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import { conversationHistoryRecoveryProps } from '../../ragConversation/conversationHistoryRecoveryProps';
import { createConversationScreenSources } from '../../ragConversation/conversationScreenSources';
import { currentConversationMessages } from '../../ragConversation/currentConversationMessages';
import { styles } from '../../ragConversation/ConversationScreen.styles';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { useConversationScreenLayout } from '../../ragConversation/useConversationScreenLayout';
import { ConversationSavedReportMessage } from './ConversationSavedReportMessage';
import { ConversationSourcePresentationScopes } from './ConversationSourcePresentationScopes';
import { createNextVisitQuestionsTheme } from './nextVisitQuestionsRoutePresentation';
import type { AiFeatureFlowScreenProps } from './AiFeatureFlowScreenTypes';
import { t } from '../../i18n';

/** History is a presentation of the existing conversation owner, not a session
 * picker or a second editable conversation. Only local reads are admitted. */
export function ConversationReadOnlyRoute({
  isEntryCurrent,
  ownsConversationPresentation,
  navigationRouteKey,
  onBack,
  onOpenSource,
  services,
}: Pick<
  AiFeatureFlowScreenProps,
  | 'isEntryCurrent'
  | 'ownsConversationPresentation'
  | 'navigationRouteKey'
  | 'onBack'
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
  const foreground = useConversationPhotoForeground();
  const [photoMount, setPhotoMount] = useState<PhotoMountedSession>();
  // The Overview root owns model selection. History observes its existing
  // attached transcript without resolving an account/catalog on navigation.
  const ownsCurrentSession = () =>
    isEntryCurrent?.() !== false && store.getSnapshot().activeId === session.id;
  // History owns a fresh native attachment only while it is the visible saved-session route.
  const durableSession = store.savedReportLease(session.id) ?? undefined;
  const ownsPhotoRoute = () =>
    Boolean(
      navigationRouteKey &&
      ownsCurrentSession() &&
      isEntryCurrent?.() === true &&
      ownsConversationPresentation?.() === true,
    );
  const mountPhotoRoute =
    foreground && ownsPhotoRoute() && durableSession !== undefined;
  const nativeColdRoute =
    mountPhotoRoute &&
    photoMount?.id === durableSession.id &&
    photoMount.version === durableSession.version &&
    photoMount.generation === capturePhotoRouteGeneration();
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
  const messages = currentConversationMessages(session, canPaint).map(
    message =>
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
          {mountPhotoRoute ? (
            <ConversationPhotoNativeMount
              durableSession={durableSession}
              onDurableMount={setPhotoMount}
            />
          ) : null}
          <ConversationWorkspace
            session={session}
            sourceActions={sources}
            isEntryCurrent={isEntryCurrent}
            routeKey={navigationRouteKey}
            photoPresentationAllowed={ownsConversationPresentation}
            photoOwnerKey={store.directPhotoDrafts}
            nativeColdRoute={nativeColdRoute}
          >
            <ConversationHistory
              {...recovery}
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
                canPaint &&
                services.dailyReport &&
                session.taskCards?.map(({ task, id }) => {
                  if (task.kind !== 'daily_report' || !task.report) return null;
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
                    <Fragment key={id}>
                      <ConversationSavedReportMessage
                        target={report}
                        services={services}
                        onOpenSource={sources.onOpenSource}
                      />
                    </Fragment>
                  );
                })
              }
            />
          </ConversationWorkspace>
        </View>
      </View>
    </ConversationSourcePresentationScopes>
  );
}
