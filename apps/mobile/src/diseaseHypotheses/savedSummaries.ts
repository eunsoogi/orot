import type { DocumentExcerptCoverage } from '../generatedReports/documentExcerptCoverage';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { RecordKind } from '@orot/storage';
import type { DiseaseHypothesisAnalysis } from './types';
import { usedConversationPhotos } from './usedConversationPhotos';
import type { HealthContextScope } from '../healthEvidence/healthContext/scope';

export interface SavedRecordSummarySource {
  readonly documentExcerptCoverage?: DocumentExcerptCoverage;
  readonly reference: EvidenceReference;
  readonly records: readonly {
    readonly kind:
      RecordKind | 'reviewed_memory' | 'manual_history' | 'meal_record';
    readonly id: string;
    readonly revision: string;
  }[];
}
export interface SavedPeriodSummarySource {
  readonly kind: 'health_context_period';
  readonly reference: EvidenceReference;
  readonly scope: HealthContextScope;
  readonly revision: string;
  readonly deletionGeneration: number;
  readonly mutationGeneration?: number;
  /** Distinct normalized measurement concepts present in the cited report;
   * absent on legacy rows and non-measurement topics. */
  readonly measurementKinds?: readonly string[];
}
/** Generated parents retain their artifact type and exact revision separately from clinical records. */
export interface SavedGeneratedSummarySource {
  readonly kind: 'generated_summary';
  readonly reference: EvidenceReference;
  readonly id: string;
  readonly revision: string;
}
export interface SavedGeneratedConversationSource {
  readonly kind: 'generated_conversation';
  readonly reference: EvidenceReference;
  readonly id: string;
  readonly revision: string;
}
export interface SavedGeneratedResearchSource {
  readonly kind: 'generated_research';
  readonly reference: EvidenceReference;
  readonly id: string;
  readonly revision: string;
}
export type SavedSummarySource =
  | SavedRecordSummarySource
  | SavedPeriodSummarySource
  | SavedGeneratedSummarySource
  | SavedGeneratedConversationSource
  | SavedGeneratedResearchSource;

export function isPeriodSummarySource(
  source: SavedSummarySource,
): source is SavedPeriodSummarySource {
  return 'kind' in source && source.kind === 'health_context_period';
}
export interface SavedSymptomSummary {
  readonly id: string;
  readonly createdAt: string;
  readonly modelName: string;
  readonly modelId: string;
  readonly providerId: string;
  /** Absent on older results that only recorded citations, not all model inputs. */
  readonly inputLineage?: 'complete';
  readonly analysis: DiseaseHypothesisAnalysis;
  readonly sources: readonly SavedSummarySource[];
  /** Imported-document names and notices fixed at save; display only. */
  readonly medicalDocuments?: unknown;
}
/** Citations alone cannot account for uncited model inputs in older summaries. */
export function hasCompleteSummaryLineage(saved: SavedSymptomSummary): boolean {
  return saved.inputLineage === 'complete';
}

/** Project a saved summary's committed analysis shape, optionally stripping live evidence arrays for archived views. */
export function projectSavedSymptomSummaryAnalysis(
  saved: SavedSymptomSummary,
  options: {
    readonly includeEvidence: boolean;
    readonly savedSummaryExtras?: Pick<
      Extract<
        NonNullable<DiseaseHypothesisAnalysis['savedSummary']>,
        { readonly status: 'saved' }
      >,
      'sourceChanged' | 'documentNotices'
    >;
  },
): DiseaseHypothesisAnalysis {
  const { analysis } = saved;
  return {
    presentation: 'symptom_summary',
    ...(analysis.omittedUnsupportedContent === true
      ? { omittedUnsupportedContent: true }
      : {}),
    ...(analysis.incompleteEvidence === true
      ? { incompleteEvidence: true }
      : {}),
    ...(usedConversationPhotos(analysis)
      ? { conversationPhotos: usedConversationPhotos(analysis) }
      : {}),
    hypotheses: analysis.hypotheses.map(section => ({
      title: section.title,
      summary: section.summary,
      missingData: section.missingData,
      uncertainty: section.uncertainty,
      // Stored references as saved: counted, never restored or re-read when stripped.
      supportingEvidence: options.includeEvidence
        ? section.supportingEvidence
        : [],
      contraryEvidence: options.includeEvidence ? section.contraryEvidence : [],
    })),
    savedSummary: {
      status: 'saved',
      id: saved.id,
      createdAt: saved.createdAt,
      modelName: saved.modelName,
      ...options.savedSummaryExtras,
    },
  };
}
export type SavedSummaryListItem = Pick<
  SavedSymptomSummary,
  'id' | 'createdAt' | 'modelName'
> & {
  readonly inputLineage?: 'unknown';
  readonly unavailableReason?: 'legacy_period_unverified';
};
/** No saved text or source payload may accompany an unverifiable legacy result. */
export type SavedSummaryUnavailable = {
  readonly status: 'unavailable';
  readonly reason: 'legacy_period_unverified';
};
export type SavedSummaryReadStatus =
  | { summary: SavedSymptomSummary; sourceChanged: boolean }
  | SavedSummaryUnavailable;
export interface SymptomSummaryHistory {
  list(before?: string): Promise<readonly SavedSummaryListItem[]>;
  read(id: string): Promise<DiseaseHypothesisAnalysis | null>;
  readStatus?(
    id: string,
  ): Promise<
    { analysis: DiseaseHypothesisAnalysis } | SavedSummaryUnavailable | null
  >;
}
export interface SymptomSummaryStorage {
  append(value: SavedSymptomSummary, signal?: AbortSignal): Promise<void>;
  /** Adds the save-time imported-document context to a new summary before
   * it is appended; display reads only that saved copy. */
  withDocumentContext?(
    value: SavedSymptomSummary,
    signal?: AbortSignal,
  ): Promise<SavedSymptomSummary>;
  list(before?: string): Promise<readonly SavedSummaryListItem[]>;
  read(id: string): Promise<SavedSymptomSummary | null>;
  /** Read content and its irreversible source-change marker from one snapshot. */
  readWithStatus(id: string): Promise<SavedSummaryReadStatus | null>;
}
