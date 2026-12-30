import type { EvidenceItem, EvidenceSearchTool } from '@orot/agent-runtime';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';
import { describeConversationToolRequest } from '../../conversationTools/conversationToolRequest';
import type { DeclaredResultTool } from '../../conversationTools/declaredToolResults';
import { unboundToolResults } from '../../conversationTools/offeredToolCompletion';
import { createSelectedRecordingTranscriptTool } from '../../conversationTools/selectedRecordingTranscriptTool';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureLocalData } from './localData';
import { selectedLocalFileEvidence } from './selectedLocalFileEvidence';
import { selectedMaterialTool } from './selectedMaterialTool';
import type { SelectedAttachment } from './isolateSelectedSourceTurn';

/**
 * The shared tools of a question with one attachment. The shared builder
 * decides the list as for every other request. At execution only the attached
 * source can be read: a file and health records are already in the first
 * request, and a recording or saved material has its own reader. Every other
 * offered tool has no handler: a read answers that it is outside consent, a
 * save that it has nothing to act on. The turn has no search consent.
 */
export async function selectedSourceTools(input: {
  readonly attachment: SelectedAttachment;
  readonly selected: NonNullable<
    Parameters<typeof describeConversationToolRequest>[0]['selected']
  >;
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly protectedCurrent: () => Promise<boolean>;
  readonly question: string;
  readonly signal: AbortSignal;
  /** Attached health records, read before the consent was asked. */
  readonly prepared?: readonly EvidenceItem[];
}): Promise<{
  readonly tools: readonly EvidenceSearchTool[];
  readonly declaredResultTools: readonly DeclaredResultTool[];
  readonly sourceKind: 'personal_record' | 'generated_artifact';
  readonly evidence?: readonly EvidenceItem[];
}> {
  const { attachment, data, registry, protectedCurrent } = input;
  const offer = offerConversationTools(
    describeConversationToolRequest({ selected: input.selected }),
  );
  const list = (...bound: EvidenceSearchTool[]) => {
    const tools = offer.select(bound);
    return {
      tools,
      declaredResultTools: unboundToolResults(offer, tools, {
        outsideConsent: () => true,
      }),
    };
  };
  if ('read' in attachment)
    return {
      ...list(
        selectedMaterialTool(data, registry, attachment, protectedCurrent),
      ),
      sourceKind: 'generated_artifact',
    };
  const sourceKind = 'personal_record';
  if ('sections' in attachment)
    return {
      ...list(),
      sourceKind,
      evidence: [
        await selectedLocalFileEvidence(
          registry,
          attachment,
          protectedCurrent,
          input.signal,
        ),
      ],
    };
  if ('records' in attachment)
    return { ...list(), sourceKind, evidence: input.prepared };
  const initial = await data.readCandidates(input.question, input.signal, {
    selection: 'saved_recording_transcript',
    sourceIds: [attachment.sourceId],
  });
  return {
    ...list(
      createSelectedRecordingTranscriptTool(
        data,
        registry,
        { ...attachment, initial },
        protectedCurrent,
      ),
    ),
    sourceKind,
  };
}
