import type { PossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  isConversationPhotoSource,
  type ConversationArtifactSource,
} from '../../conversationTools/conversationArtifactSources';
import {
  hasPossibilityCreationSeal,
  storePossibilityOriginal,
} from '../../conversationTools/possibilityOriginalReceipt';
import { retainPossibilityConsultedSourceProof } from '../../conversationTools/possibilityConsultedSources';
import {
  allowedOverviewCitationKinds,
  storeOverviewPossibilityOriginal,
} from '../../conversationTools/overviewPossibilityOriginal';
import { isPossibilityReport } from '../../ragConversation/conversationReportPresentation';
import type { ConversationRetentionCandidate } from '../../ragConversation/conversationRetention';
import type { RagConversationOutcome } from '../../ragConversation/outcome';

type Answer = Extract<RagConversationOutcome, { status: 'answer' }>;

/** Decide report status solely from the validator's seal, never from headings.
 * Strict originals stay all-personal; display-only receipts cover every other
 * allowed source; unprovable complete reports stay cards without a receipt. */
export function conversationPossibilityRetention(
  outcome: Answer,
  question: string,
  sources: readonly ConversationArtifactSource[],
  citations: readonly EvidenceReference[],
  requested: boolean,
  photoSources?: PossibilityPhotoSources,
): Pick<
  ConversationRetentionCandidate,
  | 'possibilityOriginal'
  | 'possibilityOverviewOriginal'
  | 'possibilityPhotoSources'
  | 'possibilityConversationOnly'
> {
  if (!requested) return {};
  const trimmed = question.trim();
  const isReport =
    !outcome.possibilityPartial && hasPossibilityCreationSeal(outcome, trimmed);
  if (!isReport) return { possibilityConversationOnly: true as const };
  if (!sources.length || !citations.length) return {};
  const allPersonal =
    sources.every(
      source => source.reference.sourceKind === 'personal_record',
    ) &&
    citations.every(reference => reference.sourceKind === 'personal_record');
  if (allPersonal) {
    const strict = storePossibilityOriginal(outcome, trimmed);
    if (strict)
      return retainPossibilityConsultedSourceProof(
        {
          possibilityOriginal: strict,
          ...(photoSources && { possibilityPhotoSources: photoSources }),
        },
        outcome,
        citations,
      );
  }
  if (
    sources.some(isConversationPhotoSource) ||
    citations.some(
      reference => !allowedOverviewCitationKinds.has(reference.sourceKind),
    )
  )
    return {};
  // Display-only lineage covers memories, literature, web pages and source-backed
  // reports, while requiring a fresh full-coverage validator seal.
  const report = storePossibilityOriginal(outcome, trimmed, true, true);
  if (!report) return {};
  const original = storeOverviewPossibilityOriginal(report, sources, citations);
  return {
    possibilityOverviewOriginal: original,
    ...(photoSources && { possibilityPhotoSources: photoSources }),
  };
}

/** Decide reply form before source capture so a failed capture and retry draw
 * the exact same card or prose form. */
export function unsavedPossibilityReply(
  outcome: Answer,
  candidate: ConversationRetentionCandidate | undefined,
  requested = false,
  question = '',
): Answer {
  const isReply = candidate
    ? candidate.possibilityConversationOnly
    : requested &&
      (outcome.possibilityPartial ||
        !hasPossibilityCreationSeal(outcome, question.trim()));
  return isReply ? { ...outcome, possibilityUnsavedReply: true } : outcome;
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
