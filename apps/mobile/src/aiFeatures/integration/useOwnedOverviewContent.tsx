import { useCallback, useContext } from 'react';
import type { SummarySourceNavigation } from '../../routes/overview/OverviewHealthSummaryResult';
import { OverviewOwnedArtifacts } from '../../routes/overview/OverviewOwnedArtifacts';
import { ConversationOverviewContent } from '../../ragConversation/ConversationOverviewContent';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { AiFeatureServices } from './featureServices';

export function useOwnedOverviewContent(
  isCurrent: (() => boolean) | undefined,
  services: AiFeatureServices,
  onOpenSource: SummarySourceNavigation['onOpenSource'],
  prepare: ConversationScreenProps['prepareVisitQuestions'],
  retainedPresentation?: () => boolean,
) {
  const home = useContext(ConversationOverviewContent);
  const isOwnOverviewAnalysisCover = home?.isOwnOverviewAnalysisCover;
  const retained = useCallback(
    () =>
      retainedPresentation?.() === true ||
      isOwnOverviewAnalysisCover?.() === true,
    [retainedPresentation, isOwnOverviewAnalysisCover],
  );
  if (!home) return undefined;
  return (
    <OverviewOwnedArtifacts
      isCurrent={isCurrent}
      retainedPresentation={retained}
      ownership={home.ownership}
      dedicatedReportAnalysis={home.dedicatedReportAnalysis}
      openReportAnalysis={home.openReportAnalysis}
      onReportAnalysisVisibility={home.setReportAnalysisVisible}
      services={services}
      onOpenSource={onOpenSource}
      prepare={prepare}
    >
      {home.body}
    </OverviewOwnedArtifacts>
  );
}
