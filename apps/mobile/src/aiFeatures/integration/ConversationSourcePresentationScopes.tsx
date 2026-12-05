import type { ReactNode } from 'react';
import type { ReportBookmarkVisibility } from '../../ragConversation/reportBookmarkOwnership';
import { ResolveArchivedCitationContext } from '../../ragConversation/useArchivedCitationOpen';
import type { AiFeatureServices } from './featureServices';
import { DailyReportSourceResolverContext } from './DailyReportSourceLinks';
import { DailyReportSourceSheetScopeProvider } from './DailyReportSourceSheetScope';

/** Both retained Overview and standalone Conversation use the same source ownership boundary. */
export function ConversationSourcePresentationScopes({
  owner,
  services,
  children,
}: {
  readonly owner?: ReportBookmarkVisibility;
  readonly services: Pick<
    AiFeatureServices,
    'dailyReportSources' | 'resolveArchivedCitation'
  >;
  readonly children: ReactNode;
}) {
  return (
    <DailyReportSourceResolverContext.Provider
      value={services.dailyReportSources}
    >
      <ResolveArchivedCitationContext.Provider
        value={services.resolveArchivedCitation}
      >
        <DailyReportSourceSheetScopeProvider owner={owner}>
          {children}
        </DailyReportSourceSheetScopeProvider>
      </ResolveArchivedCitationContext.Provider>
    </DailyReportSourceResolverContext.Provider>
  );
}
