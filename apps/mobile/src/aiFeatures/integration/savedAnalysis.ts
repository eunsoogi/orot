import { readPossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import { usedConversationPhotos } from '../../diseaseHypotheses/usedConversationPhotos';

/** Shared sources are captured once even when several possibilities cite them. */
export function summaryReferences(analysis: DiseaseHypothesisAnalysis) {
  return [
    ...new Map(
      analysis.hypotheses
        .flatMap(item => [...item.supportingEvidence, ...item.contraryEvidence])
        .map(ref => [JSON.stringify(ref), ref]),
    ).values(),
  ];
}
/** Rebind durable source identities without carrying transient save-status UI state. */
export function remapSavedAnalysis(
  analysis: DiseaseHypothesisAnalysis,
  map: (ref: EvidenceReference) => EvidenceReference,
): DiseaseHypothesisAnalysis {
  return {
    // An absent presentation denotes possibility exploration, including its
    // contrary evidence and uncertainty; retain that mode across source remapping.
    ...(analysis.presentation ? { presentation: analysis.presentation } : {}),
    ...(analysis.omittedUnsupportedContent === true &&
    analysis.presentation === 'symptom_summary'
      ? { omittedUnsupportedContent: true }
      : {}),
    ...(analysis.incompleteEvidence === true &&
    analysis.presentation === 'symptom_summary'
      ? { incompleteEvidence: true }
      : {}),
    ...(analysis.presentation === undefined &&
    readPossibilityPhotoSources(analysis.possibilityPhotoSources)
      ? {
          possibilityPhotoSources: readPossibilityPhotoSources(
            analysis.possibilityPhotoSources,
          ),
        }
      : {}),
    ...(usedConversationPhotos(analysis)
      ? { conversationPhotos: usedConversationPhotos(analysis) }
      : {}),
    hypotheses: analysis.hypotheses.map(item => ({
      ...item,
      supportingEvidence: item.supportingEvidence.map(map),
      contraryEvidence: item.contraryEvidence.map(map),
    })),
  };
}
