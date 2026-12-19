import type { PossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  isConversationPhotoSource,
  type ConversationArtifactSource,
} from '../../conversationTools/conversationArtifactSources';
import { storePossibilityOriginal } from '../../conversationTools/possibilityOriginalReceipt';
import { retainPossibilityConsultedSourceProof } from '../../conversationTools/possibilityConsultedSources';
import { storeOverviewPossibilityOriginal } from '../../conversationTools/overviewPossibilityOriginal';
import type { ConversationRetentionCandidate } from '../../ragConversation/conversationRetention';
import type { RagConversationOutcome } from '../../ragConversation/outcome';

/** Require the fresh structured validator's private seal. Keep every admitted
 * dependency while retaining strict originals only for the all-personal case. */
export function conversationPossibilityRetention(
  outcome: Extract<RagConversationOutcome, { status: 'answer' }>,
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
> {
  if (
    !requested ||
    outcome.completion ||
    !sources.length ||
    !citations.length ||
    citations.some(reference => reference.sourceKind !== 'personal_record')
  )
    return {};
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
      : {};
  }
  if (sources.some(isConversationPhotoSource)) return {};
  // Supplemental lineage is display-only and requires a fresh full result.
  const report = storePossibilityOriginal(outcome, question.trim(), true);
  if (!report) return {};
  const original = storeOverviewPossibilityOriginal(report, sources, citations);
  return original
    ? {
        possibilityOverviewOriginal: original,
        ...(photoSources && { possibilityPhotoSources: photoSources }),
      }
    : {};
}
