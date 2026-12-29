import { referenceOnly } from '../diseaseHypotheses/resultValidation';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type { SavedSummarySource } from '../diseaseHypotheses/savedSummaries';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { isConversationPhotoSource } from '../conversationTools/conversationArtifactSources';

const periodSourceKeys = new Set([
  'kind',
  'reference',
  'scope',
  'revision',
  'deletionGeneration',
  'measurementKinds',
]);

function hasValidNonRecordKeys(source: SavedSummarySource): boolean {
  const keys = Object.keys(source);
  if ('kind' in source && source.kind === 'health_context_period') {
    const expected = 'measurementKinds' in source ? 6 : 5;
    return (
      keys.length === expected && keys.every(key => periodSourceKeys.has(key))
    );
  }
  return keys.length === 4;
}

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
            : !hasValidNonRecordKeys(source)),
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
