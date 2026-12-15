import type { SymptomSummaryStorage } from '../../diseaseHypotheses/savedSummaries';
import {
  hasCompleteSummaryLineage,
  isPeriodSummarySource,
} from '../../diseaseHypotheses/savedSummaries';
import type {
  HealthSummaryReference,
  HealthSummaryResult,
} from '../../ragConversation/healthSummary';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { restoreSymptomSummary } from './symptomSummarySources';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import {
  parseSavedMedicalDocumentContext,
  savedMedicalDocumentNotices,
} from '../../generatedReports/medicalDocumentReportDisplay';
import { fingerprint, stableJson } from './evidenceUtils';

/** Project notices for UI only, after the exact saved result is admitted. */
export function withSavedSummaryDocumentNotices(
  analysis: DiseaseHypothesisAnalysis,
  value: unknown,
): DiseaseHypothesisAnalysis {
  const saved = analysis.savedSummary;
  const context = parseSavedMedicalDocumentContext(value);
  if (saved?.status !== 'saved' || !context) return analysis;
  const documentNotices = savedMedicalDocumentNotices(context);
  return documentNotices.length
    ? { ...analysis, savedSummary: { ...saved, documentNotices } }
    : analysis;
}

/** Restore only a real summary whose admitted period sources agree with the stored reference. */
export async function restoreHealthSummary(input: {
  reference: HealthSummaryReference;
  storage: SymptomSummaryStorage;
  registry: LocalEvidenceReferenceRegistry;
  data: AiFeatureLocalData;
}): Promise<HealthSummaryResult | null> {
  const saved = await input.storage.read(input.reference.summaryId);
  if (
    !saved ||
    !hasCompleteSummaryLineage(saved) ||
    saved.analysis.presentation !== 'symptom_summary'
  )
    return null;
  const periods = saved.sources.filter(isPeriodSummarySource);
  if (
    !periods.length ||
    periods.some(
      source =>
        stableJson(source.scope.window) !== stableJson(input.reference.window),
    )
  )
    return null;
  const analysis = await restoreSymptomSummary(
    saved,
    input.registry,
    input.data,
    true,
    'saved-source',
  );
  const latest = await input.storage.readWithStatus(saved.id);
  if (
    !latest ||
    'status' in latest ||
    fingerprint(latest.summary) !== fingerprint(saved)
  )
    return null;
  return {
    reference: input.reference,
    analysis: withSavedSummaryDocumentNotices(
      latest.sourceChanged && analysis.savedSummary?.status === 'saved'
        ? {
            ...analysis,
            savedSummary: { ...analysis.savedSummary, sourceChanged: true },
          }
        : analysis,
      latest.summary.medicalDocuments,
    ),
  };
}
