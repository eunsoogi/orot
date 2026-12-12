import { createConversationScreenHeader } from './ConversationScreenHeader';
import { conversationHistoryRecoveryProps } from './conversationHistoryRecoveryProps';
import { useConversationPresentationSnapshot } from './useConversationPresentationSnapshot';
import { useMemo } from 'react';
import { useContinuousConversationEntry } from './useContinuousConversationEntry';
import { useConversationSessions } from './ConversationSessionsContext';
import { ConversationOwnedComposer } from './ConversationOwnedComposer';
import { ConversationWorkspace } from './ConversationWorkspace';
import { ConversationOverviewWorkspace } from './ConversationOverviewWorkspace';
import { useConversationA2UILocalDraftOwner } from './conversationA2UILocalDraftOwner';
import { styles } from './ConversationScreen.styles';
import { View } from 'react-native';
import { useDockedKeyboardPadding } from '../navigation/useDockedKeyboardPadding';
import { ConversationHistory } from './ConversationHistory';
import { ConversationEntryAction } from './ConversationEntryAction';
import { ManualVisitTargetPanels } from './ManualVisitTargetPanels';
import { getRagConversationCopy } from './copy';
import { useAiFeatureScreenNavigationState } from '../aiFeatures/integration/useAiFeatureNavigationState';
import { useConversationScreenLayout } from './useConversationScreenLayout';
import { conversationEntryForSession } from './useConversationEntryIntent';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { regenerateVisitQuestions } from './conversationVisitRegenerate';
import { useConversationScreenControls } from './useConversationScreenControls';
import { ConversationPhotoConsentSurface } from './ConversationPhotoConsentSurface';
import { createConversationScreenSources } from './conversationScreenSources';
import { projectQuickChoice } from './conversationQuickChoicePreview';
import { ConversationQuickChoices } from './ConversationQuickChoices';
import * as ConversationTasks from './ConversationTaskPanels';
export function ConversationScreen({
  isEntryCurrent,
  ownsConversationPresentation = isEntryCurrent,
  entryContext,
  reuseSessionPresentation,
  navigationRouteKey,
  providerSelection,
  voiceSelection,
  renderReportTask,
  renderSavedReport,
  renderStoredReportTask,
  onNavigationStateChange,
  onBack,
  onOpenHistory,
  overviewContent,
  onOpenDailyReport,
  retainedActions,
  onSend,
  onOpenSource,
  resolveToolSource,
  resolveColdToolSource,
  prepareVisitQuestions,
  renderVisitQuestions,
  discoverManualVisits,
}: ConversationScreenProps) {
  const copy = getRagConversationCopy();
  const { setContentHeight, composerLayout } = useConversationScreenLayout();
  const store = useConversationSessions();
  const snapshot = useConversationPresentationSnapshot(store, isEntryCurrent);
  const reportOwner = useMemo(
    () =>
      renderReportTask && navigationRouteKey
        ? store.reportTaskOwner(navigationRouteKey)
        : null,
    [store, renderReportTask, navigationRouteKey],
  );
  const session = snapshot.sessions.find(
    item => item.id === snapshot.activeId,
  )!;
  const canPaint = ownsConversationPresentation?.() ?? true;
  useContinuousConversationEntry(
    store,
    entryContext,
    session,
    voiceSelection?.revision,
    !isEntryCurrent || isEntryCurrent(),
    canPaint,
    reuseSessionPresentation,
  );
  const { id, messages, pendingMessage, busy, error } = session;
  const localDraftOwner = useConversationA2UILocalDraftOwner(store, id, [
    ownsConversationPresentation,
    isEntryCurrent,
  ]);
  const preflightError =
    session.errorSurface === 'composerPreflight' ? error : '';
  const { photo, focus, quickChoices, restart, ...composer } =
    useConversationScreenControls(
      store,
      id,
      isEntryCurrent,
      voiceSelection,
      busy,
      onSend,
      retainedActions,
      prepareVisitQuestions,
    );
  const selectedReport =
    session.dailyReport ?? conversationEntryForSession(store, id)?.dailyReport;
  const sourceActions = createConversationScreenSources(
    store,
    id,
    onOpenSource,
    resolveToolSource,
  );
  useAiFeatureScreenNavigationState(
    navigationRouteKey,
    {
      hasUnsavedChanges: false,
      isRecording: false,
      hasOngoingOperation: false,
    },
    0,
    onNavigationStateChange,
  );
  const Workspace = overviewContent
    ? ConversationOverviewWorkspace
    : ConversationWorkspace;
  const keyboard = useDockedKeyboardPadding(!navigationRouteKey);
  return (
    <View
      onLayout={keyboard.onLayout}
      style={[styles.screen, { paddingBottom: keyboard.paddingBottom }]}
      testID="rag-conversation-screen"
    >
      <ConversationPhotoConsentSurface controller={store.photoConsent} />
      <View
        style={styles.content}
        testID="conversation-content-viewport"
        onLayout={event => setContentHeight(event.nativeEvent.layout.height)}
      >
        <Workspace
          {...(overviewContent
            ? {
                dismissOverviewPlainFinal: store.dismissOverviewPlainFinal,
              }
            : {})}
          localDraftOwner={localDraftOwner}
          session={session}
          sourceActions={sourceActions}
          isEntryCurrent={isEntryCurrent}
          routeKey={navigationRouteKey}
          photoPresentationAllowed={ownsConversationPresentation}
          photoOwnerKey={store.directPhotoDrafts}
          composer={
            <ConversationOwnedComposer
              referenceRouteKey={navigationRouteKey}
              referenceRevision={
                !overviewContent &&
                (!entryContext || entryContext.intent === 'conversation')
                  ? voiceSelection?.revision
                  : undefined
              }
              controls={{ ...composer, photo }}
              session={session}
              store={store}
              isEntryCurrent={isEntryCurrent}
              compact={composerLayout.compact}
              maximumInputHeight={composerLayout.maximumInputHeight}
              preflightError={preflightError}
              onSend={onSend}
              onOpenHistory={onOpenHistory}
              prepareVisitQuestions={prepareVisitQuestions}
            />
          }
        >
          {overviewContent || (
            <ConversationHistory
              previousDisplayOwner={{ store, route: isEntryCurrent }}
              coldResumeBusy={busy || session.restoring || session.retryingSave}
              onContinueCold={requestId =>
                store.resumeCold(id, requestId).catch(() => {})
              }
              {...conversationHistoryRecoveryProps(session, store, canPaint)}
              sessionId={id}
              requestSessionId={id}
              requestActivity={session.requestActivity}
              compact={composerLayout.compact}
              header={createConversationScreenHeader(
                navigationRouteKey,
                onBack,
                providerSelection,
              )}
              steeringInstructions={session.steeringInstructions}
              messages={projectQuickChoice(session, canPaint)}
              pendingMessage={pendingMessage}
              error={preflightError ? '' : error}
              unsavedCount={session.unsavedCount}
              retryingSave={session.retryingSave || busy}
              onRetrySave={() => {
                store.retrySave(id);
              }}
              {...{ ...sourceActions, replyFocus: focus }}
              resolveColdToolSource={resolveColdToolSource}
              renderVisitQuestions={
                renderVisitQuestions
                  ? message =>
                      renderVisitQuestions(message, id, store, () =>
                        regenerateVisitQuestions({
                          store,
                          sessionId: id,
                          message,
                          prepare: prepareVisitQuestions,
                        }),
                      )
                  : undefined
              }
              beforeMessages={
                <ManualVisitTargetPanels
                  content="recaps"
                  store={store}
                  sessionId={id}
                  durableSessionId={sourceActions.toolSourceSessionId}
                  discover={discoverManualVisits}
                  messages={messages}
                  session={session}
                  compact={composerLayout.compact}
                  disclaimer={copy.disclaimer}
                />
              }
              entryChoices={
                <ConversationQuickChoices>
                  <ConversationTasks.ConversationTaskHeader
                    store={store}
                    session={session}
                    onOpenSource={onOpenSource}
                    selectedReport={selectedReport}
                    routeKey={navigationRouteKey}
                    reportOwner={reportOwner}
                    onOpenDailyReport={onOpenDailyReport}
                    retainedActions={quickChoices}
                    visitAction={
                      <ConversationEntryAction
                        {...{ store, session, prepareVisitQuestions }}
                      />
                    }
                    renderReportTask={renderReportTask}
                    renderSavedReport={renderSavedReport}
                  />
                </ConversationQuickChoices>
              }
              footer={
                <ConversationTasks.ConversationStoredTaskCards
                  onRestart={restart}
                  store={store}
                  session={session}
                  onOpenSource={onOpenSource}
                  routeKey={navigationRouteKey}
                  durableSessionId={sourceActions.toolSourceSessionId}
                  renderStoredReportTask={renderStoredReportTask}
                />
              }
            />
          )}
        </Workspace>
      </View>
    </View>
  );
}
