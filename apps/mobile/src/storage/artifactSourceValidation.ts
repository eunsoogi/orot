import { isRecordKind } from '@orot/storage';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { artifactInputObject as isPlainRecord } from './conversationArtifactInput';
import { isValidMeasurementKinds } from './measurementPeriodTopic';

export type GeneratedArtifactSourceKind =
  'generated_summary' | 'generated_conversation' | 'generated_research';

export function isGeneratedArtifactSourceKind(
  kind: unknown,
): kind is GeneratedArtifactSourceKind {
  return (
    kind === 'generated_summary' ||
    kind === 'generated_conversation' ||
    kind === 'generated_research'
  );
}

/** Validate a generated-artifact parent source and its exact locator/revision binding. */
export function isValidGeneratedArtifactSource(
  source: Record<string, unknown>,
  ref: Record<string, unknown>,
): boolean {
  if (!isGeneratedArtifactSourceKind(source.kind)) return false;
  const expectedTypes =
    source.kind === 'generated_summary'
      ? ['symptom_summary', 'disease_possibilities', 'daily_report']
      : source.kind === 'generated_conversation'
        ? ['conversation_turn']
        : ['research_publication', 'research_web_explanation'];
  return (
    ref.sourceKind === 'generated_artifact' &&
    typeof source.id === 'string' &&
    source.id.length > 0 &&
    typeof source.revision === 'string' &&
    source.revision.length > 0 &&
    ref.sourceId === source.id &&
    ref.evidenceId === source.id &&
    ref.sourceRevision === source.revision &&
    ref.evidenceRevision === source.revision &&
    isPlainRecord(ref.locator) &&
    ref.locator.kind === 'generated_artifact' &&
    expectedTypes.includes(String(ref.locator.type))
  );
}

/** Validate a health-context-period source and its deletion-generation fence. */
export function isValidHealthContextPeriodSource(
  source: Record<string, unknown>,
  ref: Record<string, unknown>,
): boolean {
  const scope = parseHealthContextScope(source.scope);
  return (
    Boolean(scope) &&
    ref.sourceKind === 'personal_record' &&
    JSON.stringify(parseHealthContextScope(ref.locator)) ===
      JSON.stringify(scope) &&
    typeof source.revision === 'string' &&
    source.revision.length > 0 &&
    ref.sourceRevision === source.revision &&
    ref.evidenceRevision === source.revision &&
    Number.isSafeInteger(source.deletionGeneration) &&
    Number(source.deletionGeneration) >= 0 &&
    (source.mutationGeneration === undefined ||
      (Number.isSafeInteger(source.mutationGeneration) &&
        Number(source.mutationGeneration) >=
          Number(source.deletionGeneration))) &&
    isValidMeasurementKinds(source.measurementKinds, scope!.topic)
  );
}

/** Recognize canonical storage record kinds plus reviewed memories, manual history and meal times. */
export function isSupportedArtifactRecordKind(kind: unknown): boolean {
  return (
    typeof kind === 'string' &&
    (isRecordKind(kind) ||
      kind === 'reviewed_memory' ||
      kind === 'manual_history' ||
      kind === 'meal_record')
  );
}
