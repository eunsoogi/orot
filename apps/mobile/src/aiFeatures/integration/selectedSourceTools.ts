import type { EvidenceItem, EvidenceSearchTool } from '@orot/agent-runtime';
import { createSelectedRecordingTranscriptTool } from '../../conversationTools/selectedRecordingTranscriptTool';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureLocalData } from './localData';
import { selectedHealthRecordEvidence } from './selectedHealthRecordEvidence';
import {
  selectedLocalFileEvidence,
  selectedLocalFileTool,
} from './selectedLocalFileTool';
import { selectedAttachmentTool } from './selectedAttachmentTool';
import { selectedMaterialTool } from './selectedMaterialTool';
import type { SelectedAttachment } from './isolateSelectedSourceTurn';

/** The only reader a model may call in an attachment turn, plus the evidence
 * that is already in the first request for files and health records. */
export async function selectedSourceTools(
  attachment: SelectedAttachment,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  protectedCurrent: () => Promise<boolean>,
  signal: AbortSignal,
  prepared?: readonly EvidenceItem[],
): Promise<{
  readonly tool: EvidenceSearchTool;
  readonly evidence?: readonly EvidenceItem[];
}> {
  if ('read' in attachment)
    return {
      tool: selectedMaterialTool(data, registry, attachment, protectedCurrent),
    };
  if ('sections' in attachment)
    return {
      tool: selectedLocalFileTool(registry, attachment, protectedCurrent),
      evidence: [
        await selectedLocalFileEvidence(
          registry,
          attachment,
          protectedCurrent,
          signal,
        ),
      ],
    };
  if ('records' in attachment)
    return {
      evidence: prepared,
      tool: selectedAttachmentTool({
        id: 'attached-health-records',
        description:
          'Read the exact health records the user attached to this turn. When several records are supplied, cite only the ones used. Times are ISO instants; use the given time zone for dates. Only these rows were chosen: they are not a complete history. There is no other record, or network access, in this turn.',
        protectedCurrent,
        read: demand =>
          selectedHealthRecordEvidence(
            data,
            registry,
            attachment,
            protectedCurrent,
            demand,
          ),
      }),
    };
  return {
    tool: createSelectedRecordingTranscriptTool(
      data,
      registry,
      attachment,
      protectedCurrent,
    ),
  };
}
