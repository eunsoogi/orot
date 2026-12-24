import {
  beginVisitNotice,
  notifyVisitNotice,
} from './reviewedVisitDeletionNotice';
import { markCurrentVisitPeriod } from '../../storage/legacyVisitPeriodQuarantine';
import { prepareQuestionGenerations } from './generationMetadata';
import {
  VisitQuestionCreateSchema,
  type VisitQuestionCaveat,
  type VisitQuestionCreate,
} from '@orot/domain';
import type { AgentMemoryService } from '@orot/agent-memory';
import { localEvidenceFingerprint, visitQuestionCitationKey } from './evidence';
import type { RecordRepository } from '@orot/storage';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
  SavedQuestionRevision,
} from './taskContract';
import {
  editsSavedQuestion,
  validateQuestionIdentities,
} from './persistenceIdentity';
import {
  assertCurrentVisitQuestionRecord,
  assertNewVisitQuestionEvidence,
  assertVisitQuestionList,
  assertVisitQuestionWording,
  collectVisitQuestionCitations,
  isUpcomingConfirmedCalendarAppointment,
} from './persistenceValidation';
import {
  createReviewedVisitQuestionRecord,
  editSavedVisitQuestionRecord,
  saveReviewedVisitQuestionMemory,
} from './persistenceRecords';
import { assertHealthPeriodCurrent } from '../../storage/healthPeriodDependencies';
import { notifyReviewedQuestionCommit } from './reviewedQuestionCommits';
import { appendVisitQuestionPeriod } from '../../storage/visitQuestionPeriods';

export interface SaveReviewedVisitQuestionsInput {
  readonly appointmentId: string;
  readonly expectedAppointmentRevision: string;
  readonly questions: readonly VisitQuestionCandidate[];
  readonly expectedSavedQuestions: readonly SavedQuestionRevision[];
  readonly evidence: VisitQuestionEvidenceCollection;
  readonly repository: RecordRepository;
  readonly memory?: Pick<AgentMemoryService, 'remember'>;
  readonly now: string;
  /** Supplied only when the generating review retained its actual caveats. */
  readonly generationCaveats?: readonly VisitQuestionCaveat[];
  readonly generationQuestionIds?: readonly string[];
  /** App-written photo and meal lines of that generation, saved with it. */
  readonly generationNotices?: readonly string[];
  /** Rechecks the cited RAG and Rememori references immediately before the write. */
  readonly revalidateEvidence: (
    citations: readonly VisitQuestionEvidenceItem[],
    options?: { readonly allowEmpty: boolean },
  ) => Promise<boolean>;
}

export interface SaveReviewedVisitQuestionsResult {
  readonly questions: readonly VisitQuestionCreate[];
  readonly memoryStatus: 'saved' | 'retry_required';
}

/** Replaces only this appointment's reviewed list, then upserts its source-linked memory.
 * Only new questions are checked against the records. A saved question belongs
 * to the person: later record changes neither block it nor rewrite its sources. */
export async function saveReviewedVisitQuestions(
  input: SaveReviewedVisitQuestionsInput,
): Promise<SaveReviewedVisitQuestionsResult> {
  if (!input.appointmentId.trim())
    throw new Error('An appointment ID is required.');
  assertVisitQuestionList(input.questions);
  // The transaction below rejects a saved revision that has no matching row.
  const added = input.questions.filter(
    question => !question.identity?.expectedRevision,
  );
  for (const question of added) {
    assertVisitQuestionWording(question);
    assertNewVisitQuestionEvidence(question, input.evidence.metadataByCitation);
  }
  const citations = collectVisitQuestionCitations(added);
  const current = citations.length
    ? await input.revalidateEvidence(citations)
    : await input.revalidateEvidence(citations, { allowEmpty: true });
  if (!current) {
    throw new Error(
      'Cited evidence is no longer current. Refresh the suggestions before saving.',
    );
  }

  // Native hashing stays outside the SQL lock. Transactional source/identity checks below remain authoritative.
  const preparedGenerations = await prepareQuestionGenerations(input);

  const saved = await input.repository.transaction(async (writer, sql) => {
    const appointment = await writer.get('appointment', input.appointmentId);
    if (
      !appointment ||
      !isUpcomingConfirmedCalendarAppointment(appointment, input.now)
    ) {
      throw new Error(
        'The confirmed appointment changed or is no longer upcoming.',
      );
    }
    if (
      localEvidenceFingerprint(appointment) !==
      input.expectedAppointmentRevision
    ) {
      throw new Error(
        'The appointment changed while the question list was under review.',
      );
    }
    // Recheck edits against the appointment read in this transaction before any prior list is replaced.
    for (const question of added)
      assertNewVisitQuestionEvidence(
        question,
        input.evidence.metadataByCitation,
        appointment.effectiveAt,
      );
    for (const citation of citations) {
      const metadata = input.evidence.metadataByCitation.get(
        visitQuestionCitationKey(citation),
      );
      if (!metadata)
        throw new Error('A cited evidence reference is no longer available.');
      if (metadata.healthContextSource) {
        if (!sql)
          throw new Error('Atomic health-period validation is unavailable.');
        await assertHealthPeriodCurrent(sql, metadata.healthContextSource);
        // Photos and meals live in other stores; the review checked them just before.
      } else if (!metadata.conversationSource)
        await assertCurrentVisitQuestionRecord(
          writer,
          citation,
          metadata,
          sql,
          input.repository.manualHistory,
        );
    }

    const previous = await writer.list('visit_question');
    const existing = validateQuestionIdentities(
      previous,
      input.appointmentId,
      input.expectedSavedQuestions,
      input.questions,
    );
    const savedSourceDates: { sourceId: string; date: string }[] = [];
    const reviewed: VisitQuestionCreate[] = [];
    const changed: VisitQuestionCreate[] = [];
    for (const [index, question] of input.questions.entries()) {
      const position = index + 1;
      const row = existing.get(question.identity!.id);
      const edited = !!row && editsSavedQuestion(row, question);
      let next: VisitQuestionCreate;
      if (!row)
        next = createReviewedVisitQuestionRecord({
          appointment,
          appointmentId: input.appointmentId,
          question,
          position,
          now: input.now,
          metadataByCitation: input.evidence.metadataByCitation,
          generation: preparedGenerations[index],
        });
      else if (edited) {
        assertVisitQuestionWording(question);
        next = editSavedVisitQuestionRecord(row, question, position, input.now);
      } else next = VisitQuestionCreateSchema.parse({ ...row, position });
      reviewed.push(next);
      // An untouched question is written only when its place in the list moved.
      if (edited || row?.position !== position) changed.push(next);
      // Memory lists the dates of cited sources; a source that is gone has none.
      for (const id of row?.evidenceSpanIds ?? []) {
        const span = await writer.get('evidence_span', id);
        if (span?.effectiveAt)
          savedSourceDates.push({
            sourceId: span.sourceRecordId,
            date: span.effectiveAt,
          });
      }
    }
    const deletion = await beginVisitNotice(sql, input, reviewed);
    for (const question of changed) {
      await writer.put('visit_question', question);
      deletion.wrote(question.id);
      if (sql) await markCurrentVisitPeriod(sql, question);
      for (const source of question.healthContextSources ?? []) {
        if (!sql)
          throw new Error('Atomic health-period storage is unavailable.');
        await appendVisitQuestionPeriod(sql, question.id, source);
      }
    }
    const deleted = await deletion.finish();
    return { appointment, questions: reviewed, deleted, savedSourceDates };
  });
  notifyVisitNotice(saved.deleted);
  notifyReviewedQuestionCommit(input.appointmentId);

  // A restored legacy row has no verifiable source location; do not promote it
  // into freshly reviewed memory as though its original evidence were current.
  const memoryStatus = input.questions.some(question => question.legacySource)
    ? ('retry_required' as const)
    : await saveReviewedVisitQuestionMemory(
        input.memory,
        saved.appointment,
        input.appointmentId,
        saved.questions,
        citations,
        input.evidence.metadataByCitation,
        saved.savedSourceDates,
      );
  return { questions: saved.questions, memoryStatus };
}
