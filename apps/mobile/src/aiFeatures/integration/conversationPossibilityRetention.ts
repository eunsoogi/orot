import type { PossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  isConversationPhotoSource,
  type ConversationArtifactSource,
} from '../../conversationTools/conversationArtifactSources';
import { storePossibilityOriginal } from '../../conversationTools/possibilityOriginalReceipt';
import { retainPossibilityConsultedSourceProof } from '../../conversationTools/possibilityConsultedSources';
import { storeOverviewPossibilityOriginal } from '../../conversationTools/overviewPossibilityOriginal';
import { parsePossibilityConversationReport } from '../../ragConversation/conversationReportTemplate';
import { isPossibilityReport } from '../../ragConversation/conversationReportPresentation';
import type { ConversationRetentionCandidate } from '../../ragConversation/conversationRetention';
import type { RagConversationOutcome } from '../../ragConversation/outcome';

type Answer = Extract<RagConversationOutcome, { status: 'answer' }>;

/** Require the fresh structured validator's private seal. Keep every admitted
 * dependency while retaining strict originals only for the all-personal case. */
export function conversationPossibilityRetention(
  outcome: Answer,
  question: string,
  sources: readonly ConversationArtifactSource[],
  citations: readonly EvidenceReference[],
  requested: boolean,
  photoSources?: PossibilityPhotoSources,
  typed?: true,
): Pick<
  ConversationRetentionCandidate,
  | 'possibilityOriginal'
  | 'possibilityOverviewOriginal'
  | 'possibilityPhotoSources'
  | 'possibilityConversationOnly'
> {
  // Only a complete answer in the report template is shown as a report. For a
  // typed request it also needs a receipt. Everything else is a reply, so that
  // it never takes the place of a saved report.
  const reply =
    requested &&
    (typed ||
      outcome.possibilityPartial ||
      !parsePossibilityConversationReport(outcome.answer))
      ? { possibilityConversationOnly: true as const }
      : {};
  if (
    !requested ||
    outcome.possibilityPartial ||
    !sources.length ||
    !citations.length ||
    citations.some(reference => reference.sourceKind !== 'personal_record')
  )
    return reply;
  if (
    sources.every(source => source.reference.sourceKind === 'personal_record')
  ) {
    const report = storePossibilityOriginal(outcome, question.trim());
    return report
      ? retainPossibilityConsultedSourceProof(
          {
            possibilityOriginal: report,
            ...(photoSources && { possibilityPhotoSources: photoSources }),
          },
          outcome,
          citations,
        )
      : reply;
  }
  if (sources.some(isConversationPhotoSource)) return reply;
  // Supplemental lineage is display-only and requires a fresh full result.
  const report = storePossibilityOriginal(outcome, question.trim(), true);
  if (!report) return reply;
  const original = storeOverviewPossibilityOriginal(report, sources, citations);
  return original
    ? {
        possibilityOverviewOriginal: original,
        ...(photoSources && { possibilityPhotoSources: photoSources }),
      }
    : reply;
}

/** Which form a failed save would store is known before the write, and a retry
 * stores exactly that. */
export function unsavedPossibilityReply(
  outcome: Answer,
  candidate: ConversationRetentionCandidate | undefined,
): Answer {
  return candidate?.possibilityConversationOnly
    ? { ...outcome, possibilityUnsavedReply: true }
    : outcome;
}

/** Only the transaction's accepted candidate can identify a saved report. */
export function possibilityCommit(
  candidate: ConversationRetentionCandidate,
): Pick<
  Answer,
  | 'committedPossibilityOriginal'
  | 'committedOverviewPossibilityOriginal'
  | 'possibilityConversationOnly'
> {
  if (candidate.possibilityOriginal)
    return { committedPossibilityOriginal: true };
  // The screen reads a complete report without a receipt as well, for display.
  if (candidate.possibilityOverviewOriginal || isPossibilityReport(candidate))
    return { committedOverviewPossibilityOriginal: true };
  return candidate.possibilityConversationOnly
    ? { possibilityConversationOnly: true }
    : {};
}
