import { useCallback, type ReactNode } from 'react';
import {
  ReadOnlyReportCardContext,
  type DailyReportTask,
} from '../../ragConversation/ConversationTimelineMark';
import type { ReportBookmarkVisibility } from '../../ragConversation/reportBookmarkOwnership';
import { ResolveArchivedCitationContext } from '../../ragConversation/useArchivedCitationOpen';
import type { AiFeatureServices } from './featureServices';
import { DailyReportSourceResolverContext } from './DailyReportSourceLinks';
import { DailyReportSourceSheetScopeProvider } from './DailyReportSourceSheetScope';
import { DailyReportHeading } from './DailyReportHeading';
import { ConversationSavedReportMessage } from './ConversationSavedReportMessage';
import type { AiFeatureFlowScreenProps } from './AiFeatureFlowScreenTypes';

/** Both retained Overview and standalone Conversation use the same source ownership boundary. */
export function ConversationSourcePresentationScopes({
  owner,
  services,
  onOpenSource,
  children,
}: {
  readonly onOpenSource: AiFeatureFlowScreenProps['onOpenSource'];
  readonly owner?: ReportBookmarkVisibility;
  readonly services: Pick<
    AiFeatureServices,
    'dailyReport' | 'dailyReportSources' | 'resolveArchivedCitation'
  >;
  readonly children: ReactNode;
}) {
  // An earlier card is drawn as it is stored. One without a result shows its
  // title and day, without the lookup and the requests of a current card.
  const reportCard = useCallback(
    (task: DailyReportTask) =>
      task.report && services.dailyReport ? (
        <ConversationSavedReportMessage
          target={task.report}
          services={services}
          onOpenSource={onOpenSource}
        />
      ) : (
        <DailyReportHeading identity={task.identity} />
      ),
    [services, onOpenSource],
  );
  return (
    <DailyReportSourceResolverContext.Provider
      value={services.dailyReportSources}
    >
      <ResolveArchivedCitationContext.Provider
        value={services.resolveArchivedCitation}
      >
        <DailyReportSourceSheetScopeProvider owner={owner}>
          <ReadOnlyReportCardContext.Provider value={reportCard}>
            {children}
          </ReadOnlyReportCardContext.Provider>
        </DailyReportSourceSheetScopeProvider>
      </ResolveArchivedCitationContext.Provider>
    </DailyReportSourceResolverContext.Provider>
  );
}
