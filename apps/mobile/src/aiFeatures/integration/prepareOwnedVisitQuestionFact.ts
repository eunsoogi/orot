import {
  matchesGeneratedVisitDisplay,
  type OverviewVisitDisplayReceipt,
} from '../../routes/overview/overviewVisitDisplayReceipt';
import type { Appointment } from '@orot/domain';
import type { NextVisitQuestion } from '../../nextVisitQuestions/types';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { AiFeatureLocalData } from './localData';
import type { AiFeatureServices } from './featureServices';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint } from './evidenceUtils';
import { restoreConversationArtifact } from './restoreConversationArtifact';
import { restoreConversationVisitQuestions } from './restoreConversationVisitQuestions';
import { samePreparedVisit } from './visitRoutePreparation';
import type { loadVisitQuestionAppointment } from './visitQuestionAppointment';

type PreparedVisitQuestion = Pick<
  NextVisitQuestion<VisitQuestionEvidenceItem>,
  'identity' | 'questionText'
>;

type PreparedVisitOwner = Readonly<{
  sessionId: string;
  sessionVersion: number;
  turnId: string;
  mountedSession: number;
  displayReceipt(): OverviewVisitDisplayReceipt | undefined;
  orderQuestions<T extends PreparedVisitQuestion>(
    questions: readonly T[],
  ): T[] | undefined;
  appointment: Appointment;
  /** Positive current live presentation owner, not a ranked or archived row. */
  current(): boolean;
  protectedDataAvailable(): Promise<boolean>;
}>;

/** Issued only by the mounted request owner. Each read receives a fresh,
 * sticky platform protection witness without importing a channel bridge. */
export type PreparedVisitReceipt = Readonly<{
  select(
    appointment: Appointment,
  ): Omit<PreparedVisitOwner, 'protectedDataAvailable'> | undefined;
  openProtection(): (() => Promise<boolean | null>) | undefined;
}>;

/** Re-read the exact committed prepared card through the existing protected
 * session and reviewed-question readers. Never infer current display from a query.
 * An unsaved edit or a separately saved user-edited source is not generated-only evidence. */
export async function prepareOwnedVisitQuestionFact(input: {
  readonly owner: PreparedVisitOwner;
  readonly storage: Pick<
    ReturnType<typeof createConversationArtifactStorage>,
    'readSessionMany'
  >;
  readonly data: AiFeatureLocalData;
  readonly loadAppointment: typeof loadVisitQuestionAppointment;
  readonly loadSaved: (
    registry: LocalEvidenceReferenceRegistry,
    appointmentId: string,
  ) => ReturnType<AiFeatureServices['loadSavedVisitQuestions']>;
  readonly signal: AbortSignal;
}) {
  const { owner, signal, storage, data, loadAppointment, loadSaved } = input;
  const appointment = owner.appointment;
  const { sessionId, sessionVersion, turnId } = owner;
  const displayed = () =>
    matchesGeneratedVisitDisplay(
      owner.displayReceipt(),
      owner.mountedSession,
      turnId,
    );
  const confirm = async (demand: AbortSignal) =>
    !signal.aborted &&
    !demand.aborted &&
    owner.current() &&
    displayed() &&
    (await owner.protectedDataAvailable()) === true &&
    owner.current() &&
    displayed() &&
    !signal.aborted &&
    !demand.aborted;

  const read = async (demand: AbortSignal) => {
    try {
      if (!(await confirm(demand))) return;
      const registry = new LocalEvidenceReferenceRegistry();
      const restored = await restoreConversationArtifact({
        id: turnId,
        storage: {
          read: async id =>
            id === turnId
              ? ((
                  await storage.readSessionMany(sessionId, sessionVersion, [id])
                )[0] ?? null)
              : null,
        },
        registry,
        data,
        signal: demand,
      });
      if (
        !restored ||
        restored.status !== 'complete' ||
        restored.visitQuestions?.appointmentId !== appointment.id ||
        !(await confirm(demand))
      )
        return;
      const questions = restored.visitQuestions.candidates;
      const review = await restoreConversationVisitQuestions({
        appointmentId: appointment.id,
        ownerKey: sessionId + ':' + turnId,
        candidates: questions,
        registry,
        loadAppointment,
        loadSaved: id => loadSaved(registry, id),
        signal: demand,
      });
      if (
        !review ||
        !samePreparedVisit(appointment, review.appointment) ||
        !review.review.items.length ||
        review.review.items.some(item => item.origin !== 'candidate')
      )
        return;
      for (const item of review.review.items) {
        for (const citation of item.question.citations)
          if (
            !(await confirm(demand)) ||
            !(await review.validateSource(citation, demand))
          )
            return;
      }
      // Edit and reorder actions can change the displayed review without replacing the retained turn.
      if (!(await confirm(demand))) return;
      const displayedQuestions = owner.orderQuestions(
        review.review.items.map(item => item.question),
      );
      if (!displayedQuestions) return;
      const content =
        'prepared_visit_questions: ' +
        JSON.stringify({
          questions: displayedQuestions.map(item => item.questionText),
        });
      // A reorder also retires the result when two candidates have identical wording.
      return {
        content,
        revision: fingerprint({
          restored,
          order: displayedQuestions.map(item => item.identity?.id),
        }),
      };
    } catch {
      // An unavailable selected card must not read an older/replaced card.
    }
  };
  const prepared = await read(signal);
  if (!prepared) return;
  let retired = false;
  return {
    content: prepared.content,
    async revalidate(demand: AbortSignal) {
      if (retired) return false;
      const fresh = await read(demand);
      if (
        fresh?.revision !== prepared.revision ||
        fresh.content !== prepared.content
      )
        retired = true;
      return !retired;
    },
  };
}
