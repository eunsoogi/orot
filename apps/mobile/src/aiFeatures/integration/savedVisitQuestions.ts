import { readVisitPeriodPolicy } from '../../storage/legacyVisitPeriodQuarantine';
import { restoreQuestionGeneration } from './savedVisitQuestionGeneration';
import type { EvidenceCaveat } from '../../nextVisitQuestions/types';
import { savedVisitQuestionNotice } from './savedVisitQuestionNotice';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { RecordRepository } from '@orot/storage';
import type { LocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import type { AiFeatureLocalData } from './localData';
import { restoreSavedGeneratedSources } from './savedVisitQuestionGeneratedSources';
import { restoreVisitQuestionPeriodForHistory } from './savedVisitQuestionHealthContext';
import { fenceSavedVisitQuestionRead } from './savedVisitQuestionCommitFence';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import {
  hasStaleVisitQuestionEvidence,
  readCurrentTranscriptInvalidations,
} from './transcriptInvalidations';
import {
  isValidSavedVisitQuestion,
  reviewedAppointmentDates,
} from './savedVisitQuestionValidation';
import type { AppointmentQuestionRecord } from './savedVisitQuestionValidation';
import {
  registerSavedCitation,
  SavedVisitQuestionsReadError,
} from './savedVisitQuestionCitation';
import { savedVisitQuestionLoadFailure } from './savedVisitQuestionFailure';
export { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

import type {
  RestoredSavedVisitQuestions,
  SavedVisitQuestionsLoadState,
} from './savedVisitQuestionTypes';
export type {
  RestoredSavedVisitQuestions,
  RestoredVisitQuestion,
  SavedVisitQuestionsLoadState,
} from './savedVisitQuestionTypes';

/** Restores reviewed questions with source links that are current or explicitly marked changed. */
export async function restoreSavedVisitQuestions(input: {
  readonly appointmentId: string;
  readonly records: RecordRepository;
  readonly sourceReader: LocalHealthEvidenceRepository;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly readHealthContext?: HealthContextReader;
  readonly data?: AiFeatureLocalData;
}): Promise<RestoredSavedVisitQuestions> {
  const appointmentId = input.appointmentId.trim();
  if (!appointmentId)
    throw new SavedVisitQuestionsReadError('invalid_question');
  const fence = fenceSavedVisitQuestionRead(appointmentId);
  try {
    return await restoreFenced(input, appointmentId, fence);
  } finally {
    fence.stop();
  }
}

async function restoreFenced(
  input: Parameters<typeof restoreSavedVisitQuestions>[0],
  appointmentId: string,
  fence: ReturnType<typeof fenceSavedVisitQuestionRead>,
): Promise<RestoredSavedVisitQuestions> {
  const rows = await input.records.list('visit_question');
  const scoped = rows.filter(
    row => (row as AppointmentQuestionRecord).appointmentId === appointmentId,
  ) as AppointmentQuestionRecord[];
  const staleBeforeRestore = await readCurrentTranscriptInvalidations(
    input.records,
  );
  if (
    scoped.some(row => hasStaleVisitQuestionEvidence(staleBeforeRestore, row))
  ) {
    throw new SavedVisitQuestionsReadError('stale_artifact');
  }
  if (scoped.some(row => !isValidSavedVisitQuestion(row))) {
    throw new SavedVisitQuestionsReadError('invalid_question');
  }
  const ordered = [...scoped].sort((left, right) => {
    const positionDifference = (left.position ?? 0) - (right.position ?? 0);
    return positionDifference || left.id.localeCompare(right.id);
  });
  // Memory and structured-record rows can retain source IDs without persisting a quote span.
  const hasQuestionWithoutSourceSpan = ordered.some(
    row =>
      row.kind !== 'clarification' &&
      row.evidenceSpanIds.length === 0 &&
      !row.healthContextSources?.length &&
      !row.generatedArtifactSources?.length,
  );
  const citationCache = new Map<string, EvidenceItem>();
  const caveats = new Set<EvidenceCaveat>();
  let allGenerationMetadataRestored = true;
  let hasChangedOriginal = false;
  let hasChangedPeriod = false;
  let hasUnknownGeneratedSource = false;
  const questions = await Promise.all(
    ordered.map(async row => {
      if (!isValidSavedVisitQuestion(row)) {
        throw new SavedVisitQuestionsReadError('invalid_question');
      }
      const citations = await Promise.all(
        row.evidenceSpanIds.map(async spanId => {
          const cached = citationCache.get(spanId);
          if (cached) return cached;
          const citation = await registerSavedCitation({
            spanId,
            records: input.records,
            sourceReader: input.sourceReader,
            registry: input.registry,
          });
          citationCache.set(spanId, citation);
          return citation;
        }),
      );
      const trustedPolicy = await readVisitPeriodPolicy(input.records, row);
      if (!trustedPolicy && row.healthContextSources?.length)
        throw new SavedVisitQuestionsReadError('unverifiable_legacy_period');
      const periods = await Promise.all(
        (row.healthContextSources ?? []).map(source =>
          restoreVisitQuestionPeriodForHistory(
            source,
            input.readHealthContext,
            input.registry,
            trustedPolicy,
          ),
        ),
      );
      if (periods.some(period => period.changed)) hasChangedPeriod = true;
      const generated = await restoreSavedGeneratedSources(
        row.generatedArtifactSources ?? [],
        input.data,
        input.registry,
      );
      hasUnknownGeneratedSource ||= generated.unknown;
      const generation = await restoreQuestionGeneration(
        row,
        [
          ...citations,
          ...periods.map(period => period.item),
          ...generated.items,
        ],
        input.registry,
      );
      generation.caveats.forEach(caveat => caveats.add(caveat));
      allGenerationMetadataRestored &&= generation.complete;
      hasChangedOriginal ||= generation.changed;
      return {
        identity: {
          id: row.id,
          expectedRevision: localEvidenceFingerprint(row),
        },
        ...(row.kind ? { kind: row.kind } : {}),
        ...(row.kind !== 'clarification' &&
        citations.length === 0 &&
        periods.length === 0
          ? {
              legacySource: {
                id: row.id,
                revision: localEvidenceFingerprint(row),
              },
            }
          : {}),
        questionText: row.questionText,
        rationale: row.rationale,
        priority: row.priority,
        position: row.position,
        citations: [...citations, ...periods.map(period => period.item)],
        ...(generated.items.length
          ? { generatedArtifactContext: generated.items }
          : {}),
      };
    }),
  );
  const generatedLinks = questions.flatMap(
    question => question.generatedArtifactContext ?? [],
  );
  if (
    generatedLinks.length &&
    !(await input.registry.revalidateEvidence(
      generatedLinks,
      new AbortController().signal,
    ))
  )
    throw new SavedVisitQuestionsReadError('changed_generated_source');
  // The list is read once: a change committed during this read fails it
  // through the commit fence, and a later one is a commit event that display
  // owners apply by reading again. No second snapshot read is taken.
  fence.assertCurrent();
  const hasGeneratedOnly = questions.some(
    question =>
      question.citations.length === 0 &&
      (question.generatedArtifactContext?.length ?? 0) > 0,
  );

  return {
    appointmentId,
    questions,
    savedAppointmentDates: reviewedAppointmentDates(ordered, appointmentId),
    caveats: [...caveats],
    restorationWarning:
      hasChangedOriginal ||
      hasChangedPeriod ||
      hasUnknownGeneratedSource ||
      hasGeneratedOnly ||
      hasQuestionWithoutSourceSpan,
    // An empty appointment list has no legacy metadata to restore or warn about.
    restorationNotice: savedVisitQuestionNotice({
      allGenerationMetadataRestored,
      hasChangedOriginal,
      empty: questions.length === 0,
      hasChangedPeriod,
      hasUnknownGeneratedSource,
      hasGeneratedOnly,
      onlyClarifications: ordered.every(row => row.kind === 'clarification'),
      hasQuestionWithoutSourceSpan,
      hasPeriod: ordered.some(row => Boolean(row.healthContextSources?.length)),
      hasGeneratedSources: ordered.some(row =>
        Boolean(row.generatedArtifactSources?.length),
      ),
    }),
  };
}

/** Associates every read failure with the appointment whose saved list was requested. */
export async function loadSavedVisitQuestionState(input: {
  readonly appointmentId: string;
  readonly records: RecordRepository;
  readonly sourceReader: LocalHealthEvidenceRepository;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly readHealthContext?: HealthContextReader;
  readonly data?: AiFeatureLocalData;
}): Promise<SavedVisitQuestionsLoadState> {
  const appointmentId = input.appointmentId.trim();
  try {
    return {
      status: 'ready',
      ...(await restoreSavedVisitQuestions({ ...input, appointmentId })),
      resolveCitation: reference => input.registry.resolve(reference),
    };
  } catch (error) {
    const failureReason =
      error instanceof SavedVisitQuestionsReadError
        ? error.reason
        : 'storage_read_failed';
    return savedVisitQuestionLoadFailure(appointmentId, failureReason);
  }
}
