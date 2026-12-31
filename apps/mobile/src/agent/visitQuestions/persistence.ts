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
import type { RecordRepository } from '@orot/storage';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type {
  VisitQuestionCandidate,
  SavedQuestionRevision,
} from './taskContract';
import { validateQuestionIdentities } from './persistenceIdentity';
import { editsSavedQuestion } from './savedQuestionEdits';
import {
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
import {
  acceptedQuestions,
  assertVisitQuestionFacts,
} from './persistenceEvidence';
import {
  VisitAppointmentChangedError,
  type RefusedVisitQuestion,
} from './saveRefusal';
import { visitAppointmentRevision } from './visitAppointmentRevision';
import { notifyReviewedQuestionCommit } from './reviewedQuestionCommits';
import { closeNewQuestions } from '../../storage/closeForDeletedRecord';
import { appendVisitQuestionPeriod } from '../../storage/visitQuestionPeriods';
import { withoutMarkedRecords } from '../../storage/unmarkedRecord';
import { beginReviewMemory } from '../../storage/visitReviewMemory';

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
  /** The save took an earlier memory out of AI use. Its row changed without a
   * memory write, so open lists of saved memories learn it only from here. */
  readonly onMemoryRetired?: () => void;
}

export interface SaveReviewedVisitQuestionsResult {
  /** The stored list; a refused question is not in it. */
  readonly questions: readonly VisitQuestionCreate[];
  readonly refused: readonly RefusedVisitQuestion[];
  readonly memoryStatus: 'saved' | 'retry_required';
}

/** Replaces only this appointment's reviewed list, then writes its source-linked memory.
 * The same transaction takes the memory of the list before out of AI use, whether
 * or not the new one can be written afterwards.
 * A question keeps the sources it was written from: records that changed or were
 * deleted since neither block it nor rewrite them. No model reads a question over
 * a deleted record. A new question with a date or
 * value that its sources do not have is refused alone; the others are saved. */
export async function saveReviewedVisitQuestions(
  input: SaveReviewedVisitQuestionsInput,
): Promise<SaveReviewedVisitQuestionsResult> {
  if (!input.appointmentId.trim())
    throw new Error('An appointment ID is required.');
  assertVisitQuestionList(input.questions);
  const { metadataByCitation } = input.evidence;
  // The transaction below rejects a saved revision that has no matching row.
  const isNew = (question: VisitQuestionCandidate) =>
    !question.identity?.expectedRevision;
  const added = input.questions.filter(isNew);
  for (const question of added) {
    assertVisitQuestionWording(question);
    assertNewVisitQuestionEvidence(question, metadataByCitation);
  }
  // Native hashing stays outside the SQL lock.
  const generations = await prepareQuestionGenerations(input);

  const saved = await input.repository.transaction(async (stored, sql) => {
    const writer = withoutMarkedRecords(stored, sql);
    const appointment = await writer.get('appointment', input.appointmentId);
    if (
      !appointment ||
      !isUpcomingConfirmedCalendarAppointment(appointment, input.now)
    ) {
      throw new VisitAppointmentChangedError(
        'The confirmed appointment changed or is no longer upcoming.',
      );
    }
    if (
      visitAppointmentRevision(appointment) !==
      input.expectedAppointmentRevision
    ) {
      throw new VisitAppointmentChangedError(
        'The appointment changed while the question list was under review.',
      );
    }
    const refused: RefusedVisitQuestion[] = [];
    const accepted = acceptedQuestions(input.questions, refused, question => {
      if (isNew(question))
        assertVisitQuestionFacts(
          question,
          metadataByCitation,
          appointment.effectiveAt,
        );
    });
    const previous = await writer.list('visit_question');
    const existing = validateQuestionIdentities(
      previous,
      input.appointmentId,
      input.expectedSavedQuestions,
      input.questions,
    );
    // With every question refused there is no reviewed list to put in place.
    if (!accepted.length) return { refused };
    const savedSourceDates: { sourceId: string; date: string }[] = [];
    const reviewed: VisitQuestionCreate[] = [];
    const changed: VisitQuestionCreate[] = [];
    for (const [index, question] of accepted.entries()) {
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
          metadataByCitation,
          generation: generations[input.questions.indexOf(question)],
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
    await closeNewQuestions(sql, reviewed, existing);
    const review = await beginReviewMemory(
      ...([sql, input.appointmentId, reviewed, existing] as const),
    );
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
    return {
      ...{ appointment, accepted, deleted, savedSourceDates },
      memory: await review.finish(),
      questions: reviewed,
      refused,
    };
  });
  if (!('questions' in saved))
    return { questions: [], refused: saved.refused, memoryStatus: 'saved' };
  notifyVisitNotice(saved.deleted);
  notifyReviewedQuestionCommit(input.appointmentId);

  if (saved.memory.retired) input.onMemoryRetired?.();

  const memoryStatus = saved.memory.current
    ? ('saved' as const)
    : await saveReviewedVisitQuestionMemory(
        input.memory,
        saved.appointment,
        input.appointmentId,
        saved.memory.questions,
        collectVisitQuestionCitations(saved.accepted.filter(isNew)),
        metadataByCitation,
        saved.savedSourceDates,
      );
  return { questions: saved.questions, refused: saved.refused, memoryStatus };
}
