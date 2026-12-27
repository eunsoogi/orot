import { captureIndependentReadRevision } from '../../storage/protectedReadRevision';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { readSavedPatternAttachment } from '../../storage/savedPatternAttachment';
import { healthPatternAnswerParagraphs } from '../../routes/overview/healthPatternAnswerParagraphs';
import { presentSavedHealthPattern } from '../../routes/overview/healthPatternResultPresentation';
import { currentRecordingProtection } from '../../ragConversation/conversationRecordingPickerPage';
import type { AiFeatureLocalData } from './localData';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';

export async function readSelectedPatternDocument(
  data: AiFeatureLocalData,
  id: string,
  revision: string,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  const database = currentCanonicalEvidenceOwner();
  if (
    !database ||
    signal.aborted ||
    data.isCurrentDatabase?.() !== true ||
    !(await currentRecordingProtection()) ||
    signal.aborted ||
    currentCanonicalEvidenceOwner() !== database
  )
    return { status: 'unavailable' };
  const read = captureIndependentReadRevision(database);
  const live = () =>
    !signal.aborted &&
    read?.current() === true &&
    currentCanonicalEvidenceOwner() === database &&
    data.isCurrentDatabase?.() === true;
  let result: Awaited<ReturnType<typeof readSavedPatternAttachment>> = null;
  await database.transaction(async tx => {
    result = await readSavedPatternAttachment(tx, id, live);
  });
  const selected = result as Awaited<
    ReturnType<typeof readSavedPatternAttachment>
  >;
  if (
    !live() ||
    !selected ||
    selected.revision !== revision ||
    !(await currentRecordingProtection()) ||
    !live()
  )
    return { status: 'changed' };
  const { saved, pattern } = selected;
  const visible = presentSavedHealthPattern(pattern);
  if (!visible) return { status: 'unavailable' };
  return {
    status: 'available',
    document: {
      sourceKind: 'generated_artifact',
      metadata: {
        type: 'conversation_turn',
        id,
        originFeature: 'record_conversation',
        originSession: saved.sessionId,
        createdAt: saved.createdAt,
        eventTime: null,
        revision,
        providerId: saved.providerId,
        modelId: saved.modelId,
        completion: 'complete',
        review: 'unreviewed',
      },
      // This document is reopened by the source viewer, not sent as tool JSON.
      conversation: {
        question: visible.question,
        answer: healthPatternAnswerParagraphs(visible).join('\n\n'),
      },
      sources: [],
      sourceStatus: 'unknown',
    },
  };
}
