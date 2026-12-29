import { OverviewRemovalRoute } from '../../routes/overview/OverviewReportRemoval';
import { renderSavedFeatureScreen } from './renderSavedFeatureScreen';
import { DailyReportRoute } from '../../routes/overview/OverviewDailyReportNativeBody';
import { OverviewOwnedAnalysisRoute } from '../../routes/overview/OverviewOwnedAnalysisRoute';
import { useVisitPreparationAdapter } from './useVisitPreparationAdapter';
import { useOwnedOverviewContent } from './useOwnedOverviewContent';
import { ArchivedConversationVisitQuestions } from '../../ragConversation/ArchivedConversationVisitQuestions';
import { useAppointmentReminderRuntime } from '../../appointmentReminders/AppointmentReminderContext';
import { ConversationSourcePresentationScopes } from './ConversationSourcePresentationScopes';
import { DailyReportFlowScreen } from './DailyReportFlowScreen';
import { ConversationSavedReportMessage } from './ConversationSavedReportMessage';
import { ConversationReportTask } from './ConversationReportTask';
import { conversationIntentForRoute } from './conversationIntent';
import { AiProviderSelectorRow } from './AiProviderSelectorRow';
import { ConversationComposerFocusScope } from '../../ragConversation/ConversationComposerFocus';
import { ConversationScreen } from '../../ragConversation/ConversationScreen';
import { ConversationReadOnlyRoute } from './ConversationReadOnlyRoute';
import { useColorScheme } from 'react-native';
import { createNextVisitQuestionsTheme } from './nextVisitQuestionsRoutePresentation';
import { ConversationVisitQuestionCard } from './ConversationVisitQuestionCard';
import { defaultVisitQuestionRouteOperations } from './visitQuestionsRouteOperations';
export type {
  VisitQuestionsRenderInput,
  VisitQuestionsRouteState,
  AiFeatureFlowScreenProps,
} from './AiFeatureFlowScreenTypes';
import type { AiFeatureFlowScreenProps } from './AiFeatureFlowScreenTypes';
/** Renders one stack destination while the parent keeps source/provider overlays mounted above it. */
export function AiFeatureFlowScreen(props: AiFeatureFlowScreenProps) {
  if (props.sourceHasRetainedHistory) return null;
  if (props.route === 'conversation-history')
    return <ConversationReadOnlyRoute {...props} />;
  if (analysisKind(props.route) && !props.analysisRouteOwner) return null;
  return <EditableFeatureScreen {...props} />;
}
function analysisKind(route: AiFeatureFlowScreenProps['route']) {
  return route === 'overview-daily-summary'
    ? 'daily-summary'
    : route === 'overview-health-summary'
      ? 'health-summary'
      : route === 'overview-disease-possibilities'
        ? 'possibilities'
        : undefined;
}
function EditableFeatureScreen(props: AiFeatureFlowScreenProps) {
  const {
    isEntryCurrent,
    ownsConversationPresentation,
    route,
    navigationRouteKey,
    analysisRouteOwner,
    onFeatureNavigationStateChange,
    onBack,
    onOpenProviderSelection,
    onOpenConversationHistory,
    onOpenDailyReport,
    onOpenVisitQuestions,
    onOpenDiseaseHypotheses,
    reportOwnsOperation,
    onOpenSource,
    resolveSelectedAi,
    confirmConsent,
    consent,
    selectedAiRevision,
    services,
  } = props;
  const prepare = useVisitPreparationAdapter(
    services,
    resolveSelectedAi,
    confirmConsent,
    consent,
  );
  const dashboard = useOwnedOverviewContent(
    isEntryCurrent,
    services,
    onOpenSource,
    prepare,
    reportOwnsOperation === false ? undefined : ownsConversationPresentation,
  );
  const analysis = analysisKind(route);
  const home =
    analysis === 'daily-summary' ? (
      <DailyReportRoute {...props} />
    ) : analysis && analysisRouteOwner ? (
      <OverviewOwnedAnalysisRoute
        kind={analysis}
        ownership={analysisRouteOwner}
        isCurrent={isEntryCurrent}
        services={services}
        onOpenSource={onOpenSource}
      />
    ) : (
      dashboard
    );
  const providerSelection = (
    <AiProviderSelectorRow
      embedded
      onPress={onOpenProviderSelection}
      resolveSelectedAi={resolveSelectedAi}
      revision={selectedAiRevision}
    />
  );
  const intent = conversationIntentForRoute(route);
  const reminderRuntime = useAppointmentReminderRuntime();
  const followUp = reminderRuntime?.dailyReportFollowUps.get(
    navigationRouteKey ?? '',
  );
  const colorScheme = useColorScheme();
  const conversationScreen = (
    <ConversationScreen
      isEntryCurrent={isEntryCurrent}
      ownsConversationPresentation={ownsConversationPresentation}
      reuseSessionPresentation={Boolean(analysis)}
      entryContext={
        analysis
          ? undefined
          : {
              intent: intent ?? 'conversation',
              entryKey: navigationRouteKey ?? route,
              appointmentId: reminderRuntime?.overviewPreparationTargets.get(
                navigationRouteKey ?? '',
              ),
              ...(followUp ? { dailyReport: followUp } : {}),
            }
      }
      providerSelection={providerSelection}
      voiceSelection={{
        revision: selectedAiRevision,
        resolve: resolveSelectedAi,
      }}
      renderStoredReportTask={(card, onChat, onTaskIdentity, onTaskResult) => (
        <ConversationReportTask
          card={card}
          services={services}
          onChat={onChat}
          onTaskIdentity={onTaskIdentity}
          onTaskResult={onTaskResult}
          onBack={onBack}
          onOpenSource={onOpenSource}
          ownsOperation={reportOwnsOperation}
        />
      )}
      renderSavedReport={
        services.dailyReport
          ? report => (
              <ConversationSavedReportMessage
                target={report}
                services={services}
                onOpenSource={onOpenSource}
              />
            )
          : undefined
      }
      renderReportTask={
        route === 'daily-report'
          ? (
              onChat,
              onTaskIdentity,
              onTaskResult,
              expectedReport,
              taskRevision,
            ) => (
              <DailyReportFlowScreen
                services={services}
                routeKey={navigationRouteKey}
                providerSelection={null}
                onBack={onBack}
                onChat={onChat}
                onTaskIdentity={onTaskIdentity}
                onTaskResult={onTaskResult}
                expectedReport={expectedReport}
                taskRevision={taskRevision}
                onOpenSource={onOpenSource}
                ownsOperation={reportOwnsOperation}
                fallback={null}
                inline
              />
            )
          : undefined
      }
      navigationRouteKey={navigationRouteKey}
      onNavigationStateChange={onFeatureNavigationStateChange}
      onBack={onBack}
      onOpenHistory={onOpenConversationHistory}
      overviewContent={
        analysis && analysisRouteOwner ? (
          <OverviewRemovalRoute
            value={{ ownership: analysisRouteOwner, back: props.onBack }}
          >
            {home}
          </OverviewRemovalRoute>
        ) : (
          home
        )
      }
      onOpenDailyReport={onOpenDailyReport}
      retainedActions={{
        possibilities: onOpenDiseaseHypotheses,
        visitQuestions: onOpenVisitQuestions,
      }}
      onSend={services.sendRagMessage}
      onOpenSource={onOpenSource}
      resolveToolSource={services.resolveToolSource}
      resolveColdToolSource={services.resolveColdConversationToolSource}
      discoverManualVisits={services.conversationArtifacts}
      prepareVisitQuestions={prepare}
      renderVisitQuestions={(message, sessionId, store, onRegenerate) =>
        message.savedHistoryDisplayOnly && message.archivedVisitBookmark ? (
          <ArchivedConversationVisitQuestions
            key={message.archivedVisitBookmark.key}
            message={message}
            sessionId={sessionId}
            store={store}
            visible={isEntryCurrent}
            theme={createNextVisitQuestionsTheme(colorScheme === 'dark')}
            onRegenerate={onRegenerate}
          />
        ) : (
          <ConversationVisitQuestionCard
            message={message}
            sessionId={sessionId}
            store={store}
            operations={defaultVisitQuestionRouteOperations}
            services={services}
            onOpenSource={onOpenSource}
            theme={createNextVisitQuestionsTheme(colorScheme === 'dark')}
            onRegenerate={onRegenerate}
          />
        )
      }
    />
  );
  const conversation = (
    <ConversationSourcePresentationScopes
      owner={isEntryCurrent}
      services={services}
      onOpenSource={onOpenSource}
    >
      <ConversationComposerFocusScope
        enabled={
          analysis === 'health-summary' && Boolean(services.healthPatternRoute)
        }
      >
        {conversationScreen}
      </ConversationComposerFocusScope>
    </ConversationSourcePresentationScopes>
  );
  if (analysis || intent !== null) return conversation;
  return renderSavedFeatureScreen(props, conversation);
}
