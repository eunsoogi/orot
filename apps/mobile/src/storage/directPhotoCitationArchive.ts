import { referenceOnly } from '../diseaseHypotheses/resultValidation';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type { SavedSummarySource } from '../diseaseHypotheses/savedSummaries';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { isConversationPhotoSource } from '../conversationTools/conversationArtifactSources';

/** Only source identities are stored. Adapt to the existing archive validator
 * in memory, including for a photo without an authored question. */
export function photoCitationArchive(
  id: string,
  sessionId: string,
  createdAt: string,
  serialized: unknown,
) {
  if (typeof serialized !== 'string') return;
  try {
    const sources: SavedSummarySource[] = JSON.parse(serialized);
    if (
      !Array.isArray(sources) ||
      !sources.length ||
      sources.some(
        source =>
          isConversationPhotoSource(source) ||
          source.reference.sourceKind === 'external_medical' ||
          stableJson(source.reference) !==
            stableJson(referenceOnly(source.reference)) ||
          ('records' in source
            ? Object.keys(source).length !== 2 ||
              source.records.some(record => Object.keys(record).length !== 3)
            : Object.keys(source).length !==
              (source.kind === 'health_context_period' ? 5 : 4)),
      )
    )
      return;
    const value = {
      id,
      sessionId,
      createdAt,
      providerId: 'direct-photo',
      modelId: 'direct-photo',
      question: id,
      answer: id,
      status: 'complete' as const,
      sources,
      citations: sources.map(s => s.reference),
    };
    return decodeConversationArtifact(JSON.stringify(value))
      ? value
      : undefined;
  } catch {
    return;
  }
}
