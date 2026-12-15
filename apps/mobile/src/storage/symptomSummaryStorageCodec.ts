import { readPossibilityPhotoSources } from '../diseaseHypotheses/possibilityPhotoSources';
import type { JsonValue } from '@orot/model-runtime';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedSymptomSummary } from '../diseaseHypotheses/savedSummaries';
import { validateDiseaseHypothesisResult } from '../diseaseHypotheses/resultValidation';
import { MAX_SYMPTOM_SUMMARY_SECTIONS } from '../diseaseHypotheses/types';
import {
  isGeneratedArtifactSourceKind,
  isSupportedArtifactRecordKind,
  isValidGeneratedArtifactSource,
  isValidHealthContextPeriodSource,
} from './artifactSourceValidation';
import { artifactInputObject as object } from './conversationArtifactInput';
function reference(value: unknown): value is EvidenceReference {
  return (
    object(value) &&
    [
      'personal_record',
      'reviewed_memory',
      'external_medical',
      'generated_artifact',
    ].includes(String(value.sourceKind)) &&
    [
      'sourceId',
      'sourceRevision',
      'evidenceId',
      'evidenceRevision',
      'reviewState',
    ].every(key => typeof value[key] === 'string') &&
    (value.effectiveTime === null || typeof value.effectiveTime === 'string')
  );
}
/** Corrupt or unsupported rows are unavailable; stored JSON is never trusted as executable source identity. */
export function decodeSavedSymptomSummary(
  serialized: unknown,
): SavedSymptomSummary | null {
  if (typeof serialized !== 'string') return null;
  try {
    const value: unknown = JSON.parse(serialized);
    if (
      !object(value) ||
      !['id', 'createdAt', 'modelName', 'modelId', 'providerId'].every(
        key => typeof value[key] === 'string' && value[key].length > 0,
      ) ||
      !Number.isFinite(Date.parse(value.createdAt as string)) ||
      !object(value.analysis) ||
      (value.inputLineage !== undefined && value.inputLineage !== 'complete') ||
      !Array.isArray(value.sources)
    )
      return null;
    if (
      value.analysis.presentation !== undefined &&
      value.analysis.presentation !== 'symptom_summary'
    )
      return null;
    if (
      value.analysis.possibilityPhotoSources !== undefined &&
      (value.analysis.presentation !== undefined ||
        !readPossibilityPhotoSources(value.analysis.possibilityPhotoSources))
    )
      return null;
    const factualSummary = value.analysis.presentation === 'symptom_summary';
    for (const source of value.sources) {
      if (object(source) && isGeneratedArtifactSourceKind(source.kind)) {
        const ref = source.reference;
        if (
          !reference(ref) ||
          !isValidGeneratedArtifactSource(
            source,
            ref as unknown as Record<string, unknown>,
          )
        )
          return null;
        continue;
      }
      if (object(source) && source.kind === 'health_context_period') {
        const ref = source.reference;
        if (
          !reference(ref) ||
          !isValidHealthContextPeriodSource(
            source,
            ref as unknown as Record<string, unknown>,
          )
        )
          return null;
        continue;
      }
      if (
        !object(source) ||
        !reference(source.reference) ||
        (object(source.reference.locator) &&
          source.reference.locator.kind === 'health_context_period') ||
        !Array.isArray(source.records) ||
        source.records.some(
          record =>
            !object(record) ||
            !isSupportedArtifactRecordKind(record.kind) ||
            typeof record.id !== 'string' ||
            typeof record.revision !== 'string',
        )
      )
        return null;
    }
    const refs = value.sources.map(
      source => source.reference as EvidenceReference,
    );
    const validated = validateDiseaseHypothesisResult(
      { hypotheses: value.analysis.hypotheses } as JsonValue,
      {
        request: '',
        evidence: {
          items: refs.map(ref => ({ ...ref, content: '' })),
          coverage: [],
          conflicts: [],
        },
      },
      {
        // Restoring a possibility must not inherit the factual summary's more
        // permissive section count or omit its required uncertainty disclosure.
        allowEmptyUncertainty: factualSummary,
        maxSections: factualSummary ? MAX_SYMPTOM_SUMMARY_SECTIONS : 3,
      },
    );
    if (validated.status !== 'valid') return null;
    return value as unknown as SavedSymptomSummary;
  } catch {
    return null;
  }
}
