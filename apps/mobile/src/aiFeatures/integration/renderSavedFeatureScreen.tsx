import type { ReactElement } from 'react';
import { SummaryHistoryScreen } from '../../diseaseHypotheses/SummaryHistoryScreen';
import { ConversationSummaryHistory } from '../../diseaseHypotheses/ConversationSummaryHistory';
import type { AiFeatureFlowScreenProps } from './AiFeatureFlowScreenTypes';

/** Keeps the pre-existing saved/history destinations separate from the canonical composer. */
export function renderSavedFeatureScreen(
  {
    route,
    renderVisitQuestions,
    navigationRouteKey,
    onBack,
    onOpenProviderSelection,
    onOpenSource,
    onRouteStateChange,
    resolveSelectedAi,
    confirmConsent,
    consent,
    services,
    selectedAiRevision,
    onFeatureNavigationStateChange,
    onOpenHealthSummary,
    onRestoreSummary,
  }: AiFeatureFlowScreenProps,
  conversation: ReactElement,
) {
  switch (route) {
    case 'daily-report':
      return conversation;
    case 'saved-visit-questions':
      return renderVisitQuestions
        ? renderVisitQuestions({
            readOnly: true,
            navigationRouteKey,
            onBack,
            onOpenProviderSelection,
            onOpenSource,
            onRouteStateChange,
            resolveSelectedAi,
            confirmConsent,
            consent,
            resolveSource: services.resolveSource,
            generatedArtifactTools: services.generatedArtifactTools,
            registerVisitQuestionSource: services.registerVisitQuestionSource,
            selectedAiRevision,
            loadSavedVisitQuestions: services.loadSavedVisitQuestions,
          })
        : conversation;
    case 'saved-analysis':
      return (
        <ConversationSummaryHistory
          navigationRouteKey={navigationRouteKey}
          onNavigationStateChange={onFeatureNavigationStateChange}
          onRegenerate={onOpenHealthSummary}
          history={services.summaryHistory}
          onOpenSource={onOpenSource}
        />
      );
    case 'summary-history':
      return services.summaryHistory && onRestoreSummary ? (
        <SummaryHistoryScreen
          onRegenerate={onOpenHealthSummary}
          history={services.summaryHistory}
          onRestore={onRestoreSummary}
        />
      ) : (
        conversation
      );
    default:
      return conversation;
  }
}
