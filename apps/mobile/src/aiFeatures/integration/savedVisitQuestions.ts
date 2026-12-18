import { reportOverviewRead } from '../../storage/overviewReadDiagnostics';
import { traceOverviewCard } from '../../storage/overviewCardTrace';
import { readableRecordOwner } from '../../storage/readableRecordList';
import { readVisitPeriodPolicy } from '../../storage/legacyVisitPeriodQuarantine';
import * as savedGeneration from './savedVisitQuestionGeneration';
import type { EvidenceCaveat } from '../../nextVisitQuestions/types';
import { savedVisitQuestionNotice } from './savedVisitQuestionNotice';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { RecordRepository } from '@orot/storage';
import type { LocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import type { AiFeatureLocalData } from './localData';
import { registerSavedGeneratedSources } from './savedVisitQuestionGeneratedSources';
import { savedConversationCitations } from './savedVisitQuestionConversationSources';
import { registerSavedVisitPeriod } from './savedVisitQuestionHealthContext';
import { readSavedGeneratedAccess } from './savedVisitGeneratedAccess';
import { fenceSavedVisitQuestionRead } from './savedVisitQuestionCommitFence';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import {
  hasStaleVisitQuestionEvidence,
  readCurrentTranscriptInvalidations,
} from './transcriptInvalidations';
import {
  isValidSavedVisitQuestion,
  latestSavedVisitQuestionInstant,
  reviewedAppointmentDates,
  lacksSourceSpan,
} from './savedVisitQuestionValidation';
import {
  registerSavedSpanCitation,
  SavedVisitQuestionsReadError,
} from './savedVisitQuestionCitation';
import { savedVisitQuestionLoadFailure } from './savedVisitQuestionFailure';
import { listAppointmentQuestionRows } from './savedVisitQuestionRows';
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

/** Shows reviewed questions as saved. Source links are opened and checked
 * only on demand; only stored access, deletion and stale-transcript markers
 * apply here. */
export async function restoreSavedVisitQuestions(input: {
  readonly appointmentId: string;
  readonly records: RecordRepository;
  readonly sourceReader?: LocalHealthEvidenceRepository;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly readHealthContext?: HealthContextReader;
  readonly data?: AiFeatureLocalData;
  readonly currentReadOnly?: () => boolean;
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
  const scoped = await listAppointmentQuestionRows(
    input.records,
    appointmentId,
  );
  const staleBeforeRestore = await readCurrentTranscriptInvalidations(
    input.records,
  );
  if (
    scoped.some(row => hasStaleVisitQuestionEvidence(staleBeforeRestore, row))
  ) {
    throw new SavedVisitQuestionsReadError('stale_artifact');
  }
  const valid = scoped.filter(isValidSavedVisitQuestion);
  if (valid.length !== scoped.length)
    throw new SavedVisitQuestionsReadError('invalid_question');
  const ordered = [...valid].sort((left, right) => {
    const positionDifference = (left.position ?? 0) - (right.position ?? 0);
    return positionDifference || left.id.localeCompare(right.id);
  });
  const hasQuestionWithoutSourceSpan = ordered.some(lacksSourceSpan);
  // Saved links register stored identities; link bodies remain unopened.
  const access = await readSavedGeneratedAccess(
    input.records,
    ordered.flatMap(row => row.generatedArtifactSources ?? []),
  );
  if (access.withdrawn)
    throw new SavedVisitQuestionsReadError('changed_generated_source');
  const sessions = new Set(access.sessions);
  const citationCache = new Map<string, EvidenceItem>();
  const caveats = new Set<EvidenceCaveat>();
  let allGenerationMetadataRestored = true;
  const questions = [];
  for (const row of ordered) {
    const citations = row.evidenceSpanIds.map(spanId => {
      const cached = citationCache.get(spanId);
      if (cached) return cached;
      const citation = registerSavedSpanCitation({
        spanId,
        records: input.records,
        sourceReader: input.sourceReader,
        registry: input.registry,
      });
      citationCache.set(spanId, citation);
      return citation;
    });
    const policy = await readVisitPeriodPolicy(
      input.records,
      row,
      input.currentReadOnly,
    ).catch((error: unknown) => {
      if (error instanceof SavedVisitQuestionsReadError) throw error;
      if (input.currentReadOnly)
        throw new SavedVisitQuestionsReadError('unverifiable_legacy_period');
      return undefined;
    });
    if (
      policy === false &&
      (input.currentReadOnly || row.healthContextSources?.length)
    )
      throw new SavedVisitQuestionsReadError('unverifiable_legacy_period');
    const trustedPolicy = policy === true;
    const periods = [
      ...(row.healthContextSources ?? []).map(source =>
        registerSavedVisitPeriod(
          source,
          input.readHealthContext,
          input.registry,
          trustedPolicy,
        ),
      ),
      ...savedConversationCitations(row.conversationSources, input.registry),
    ];
    const generated = registerSavedGeneratedSources(
      row.generatedArtifactSources ?? [],
      input.data,
      input.registry,
    );
    const generation = savedGeneration.readQuestionGeneration(row);
    generation.caveats.forEach(caveat => caveats.add(caveat));
    allGenerationMetadataRestored &&= generation.complete;
    questions.push({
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
      citations: [...citations, ...periods],
      ...(generated.length ? { generatedArtifactContext: generated } : {}),
      ...(generation.undatedDocumentIds.length
        ? { undatedDocumentIds: generation.undatedDocumentIds }
        : {}),
    });
  }
  await fence.assertCurrent(input, ordered, sessions);
  const hasGeneratedOnly = questions.some(
    question =>
      question.citations.length === 0 &&
      (question.generatedArtifactContext?.length ?? 0) > 0,
  );
  return {
    appointmentId,
    savedQuestionGroupCreatedAt: latestSavedVisitQuestionInstant(ordered),
    questions,
    savedAppointmentDates: reviewedAppointmentDates(ordered, appointmentId),
    ...(sessions.size ? { generatedSessions: [...sessions] } : {}),
    caveats: [...caveats],
    localNotices: savedGeneration.savedGenerationNotices(ordered),
    restorationWarning: hasGeneratedOnly || hasQuestionWithoutSourceSpan,
    // An empty appointment list has no legacy metadata to restore or warn about.
    restorationNotice: savedVisitQuestionNotice({
      allGenerationMetadataRestored,
      empty: questions.length === 0,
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
  readonly sourceReader?: LocalHealthEvidenceRepository;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly readHealthContext?: HealthContextReader;
  readonly data?: AiFeatureLocalData;
  readonly currentReadOnly?: () => boolean;
}): Promise<SavedVisitQuestionsLoadState> {
  const appointmentId = input.appointmentId.trim();
  const trace = traceOverviewCard(
    'visit_questions',
    'live',
    readableRecordOwner(input.records),
  );
  try {
    const saved = await restoreSavedVisitQuestions({ ...input, appointmentId });
    return trace.hand({
      status: 'ready',
      ...saved,
      resolveCitation: reference => input.registry.resolve(reference),
    });
  } catch (error) {
    const failureReason =
      error instanceof SavedVisitQuestionsReadError
        ? error.reason
        : 'storage_read_failed';
    if (failureReason === 'storage_read_failed')
      reportOverviewRead('visit_questions', { error });
    return trace.hand(
      savedVisitQuestionLoadFailure(appointmentId, failureReason),
      failureReason === 'storage_read_failed'
        ? { error }
        : { reason: failureReason },
    );
  }
}
