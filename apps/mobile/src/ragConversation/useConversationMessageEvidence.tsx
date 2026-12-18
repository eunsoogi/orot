import { ConversationLocalFileSources } from './ConversationLocalFileSources';
import { localFileCitationFor } from './ephemeralLocalFileCitations';
import {
  ResolveArchivedCitationContext,
  useArchivedCitationOpen,
} from './useArchivedCitationOpen';
import { useContext, useMemo, useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import { DailyReportSourceResolverContext } from '../aiFeatures/integration/DailyReportSourceLinks';
import { DailyReportConversationSourceLinks } from '../aiFeatures/integration/DailyReportConversationSourceLinks';
import type { ColdConversationSourceOwner } from '../aiFeatures/integration/coldConversationSourceResolvers';
import { t } from '../i18n';
import type { DisplayMessage } from './conversationDisplayMessage';
import { analysisSourceIdentity } from './analysisSourceIdentity';
import { evidenceSourceKey } from './evidenceSourceCount';
import { ConversationSources } from './ConversationSources';

const noReferences: readonly EvidenceReference[] = [];

/** Own this row's evidence display and immediately suppress confirmed stale report revisions. */
export function useConversationMessageEvidence({
  suppliedMessage,
  showCitations,
  onOpenSource,
  onLinkError,
}: {
  readonly suppliedMessage: DisplayMessage;
  readonly showCitations: boolean;
  readonly onOpenSource: (
    reference: EvidenceReference,
    owner?: ColdConversationSourceOwner,
  ) => void;
  readonly onLinkError: () => void;
}) {
  const resolveDailyReport = useContext(DailyReportSourceResolverContext);
  const resolveArchivedCitation = useContext(ResolveArchivedCitationContext);
  const [unavailableReportKey, setUnavailableReportKey] = useState<string>();
  const target = suppliedMessage.dailyReport;
  const reportKey = target
    ? JSON.stringify([target.identity.key, target.runId, target.revision])
    : undefined;
  // A confirmed stale revision may remain in the transcript until its owner
  // refreshes. Suppress only this row's prose and sources immediately.
  const message: DisplayMessage =
    !suppliedMessage.savedHistoryDisplayOnly &&
    reportKey !== undefined &&
    unavailableReportKey === reportKey
      ? {
          id: suppliedMessage.id,
          role: suppliedMessage.role,
          content: t('dailyReport.sourceError'),
          restoredHistory: suppliedMessage.restoredHistory,
        }
      : suppliedMessage;
  // Alias identity belongs to this answer, never to whichever run is globally current.
  const openSource = (reference: EvidenceReference) =>
    message.sourceOwner
      ? onOpenSource(reference, message.sourceOwner)
      : onOpenSource(reference);
  const openArchived = useArchivedCitationOpen(
    message.archivedCitationTarget,
    onOpenSource,
    onLinkError,
  );
  const summary = message.healthSummary;
  const summaryTarget = message.archivedCitationTarget;
  const openArchivedSummary = useArchivedCitationOpen(
    summary?.archivedSummaryRevision && summaryTarget
      ? {
          ...summaryTarget,
          summary: {
            id: summary.reference.summaryId,
            revision: summary.archivedSummaryRevision,
          },
        }
      : undefined,
    onOpenSource,
    onLinkError,
  );
  // An archived Daily Summary answer whose cited source was deleted keeps
  // its remaining citations (#3158); the grouped button would reopen the
  // removed report, so they open one by one through the archive.
  // With no citation left, nothing is shown rather than the report button.
  // A count of 0 is only ever kept for withdrawn evidence; the archive
  // target is dropped with the last citation, so it cannot be required.
  const withdrawn = message.savedCitationSourceCount === 0;
  // A live summary already owns these exact references below its body.
  // Keep independent conversation citations and their original opener.
  const originalReferences = message.citations ?? noReferences;
  const visibleReferences = useMemo(() => {
    const summarySourceKeys = new Set(
      summary && !summary.archivedSectionCitations
        ? summary.analysis.hypotheses.flatMap(section =>
            [...section.supportingEvidence, ...section.contraryEvidence].map(
              analysisSourceIdentity,
            ),
          )
        : [],
    );
    const seen = new Set<string>();
    return originalReferences.filter(reference => {
      if (summarySourceKeys.has(analysisSourceIdentity(reference)))
        return false;
      const key = evidenceSourceKey(reference);
      if (key === undefined || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [originalReferences, summary]);
  const fileSource = showCitations ? localFileCitationFor(message) : undefined;
  const citations = fileSource ? (
    <ConversationLocalFileSources source={fileSource} />
  ) : showCitations &&
    message.dailyReport &&
    resolveDailyReport &&
    !withdrawn ? (
    <DailyReportConversationSourceLinks
      key={reportKey}
      {...message.dailyReport}
      resolve={resolveDailyReport}
      testIDPrefix={`rag-conversation-message-${message.id}-report`}
      onOpen={onOpenSource}
      onStale={() => {
        if (!message.savedHistoryDisplayOnly)
          setUnavailableReportKey(reportKey);
        onLinkError();
      }}
    />
  ) : showCitations ? (
    <ConversationSources
      testIDPrefix={`rag-conversation-message-${message.id}`}
      references={visibleReferences}
      wrap={Boolean(message.healthPattern)}
      archived={
        message.archivedCitationTarget && message.savedCitations
          ? { citations: message.savedCitations, open: openArchived }
          : undefined
      }
      onOpenSource={openSource}
      onLinkError={onLinkError}
    />
  ) : null;
  // Archived actions must reread the owning protected archive through its existing opener.
  const passageEvidence =
    showCitations &&
    !message.archivedCitationTarget &&
    message.localClaimPassages?.length &&
    message.citations?.length
      ? {
          passages: message.localClaimPassages,
          citations: message.citations,
          open: openSource,
        }
      : undefined;
  return {
    message,
    openSource,
    citations,
    // Saved source labels only become controls under the exact archive binding.
    openArchivedSummary:
      summary?.archivedSummaryRevision &&
      summaryTarget &&
      resolveArchivedCitation
        ? openArchivedSummary
        : undefined,
    passageEvidence,
  };
}
