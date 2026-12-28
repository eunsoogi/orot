import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import type { Appointment } from '@orot/domain';
import { prepareVisitQuestionContext } from '../../../agent/visitQuestions/evidenceService';
import { saveReviewedVisitQuestions } from '../../../agent/visitQuestions/persistence';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

interface ReviewedSavePorts {
  readonly context?: Partial<Parameters<typeof prepareVisitQuestionContext>[0]>;
  readonly memory?: Parameters<typeof saveReviewedVisitQuestions>[0]['memory'];
}

/** Replace only the native context dependencies. The route rechecks the appointment
 * and writes the review through the production transaction on the mounted store. */
export function installTypedVisitReviewedSave(
  repository: ReturnType<typeof createRecordRepository>,
  appointment: Appointment,
  ports: ReviewedSavePorts = {},
) {
  return jest
    .mocked(defaultVisitQuestionRouteOperations.save)
    .mockImplementation(input =>
      saveVisitQuestionRoute(input, async () => ({
        async prepareUpcomingVisitQuestionContext(options) {
          const prepared = await prepareVisitQuestionContext({
            ...options,
            repository,
            queryService: {
              queryNextConfirmedCalendarAppointment: async () => ({
                status: 'available',
                appointment,
              }),
              searchMemory: async () => ({
                status: 'available',
                hits: [],
                limit: 3,
              }),
            },
            rag: { index: jest.fn(), search: jest.fn(async () => []) },
            buildChunks: async () => [],
            ...ports.context,
          });
          if (prepared.status !== 'ready') return prepared;
          return {
            ...prepared,
            saveReviewedQuestions: (
              questions,
              expectedSavedQuestions,
              generationCaveats,
              generationQuestionIds,
              generationNotices,
            ) =>
              saveReviewedVisitQuestions({
                questions,
                expectedSavedQuestions,
                generationCaveats,
                generationQuestionIds,
                generationNotices,
                appointmentId: prepared.appointment.id,
                expectedAppointmentRevision: prepared.appointmentRevision,
                evidence: prepared.evidence,
                revalidateEvidence: prepared.revalidateEvidence,
                repository,
                memory: ports.memory,
                now: options.now,
              }),
          };
        },
      })),
    );
}

export async function saveTypedVisitReview(question: string) {
  const review = screen
    .getAllByTestId('inline-visit-review')
    .find(card => within(card).queryByText(question));
  if (!review) throw new Error('The selected typed review is unavailable');
  await fireEvent.press(within(review).getByTestId('inline-visit-select-0'));
  await fireEvent.press(within(review).getByTestId('inline-visit-save'));
}

export async function expectTypedVisitSaved(
  database: SqlDatabase,
  appointmentId: string,
  question?: string,
) {
  const repository = createRecordRepository(database);
  await waitFor(async () => {
    const rows = await repository.list('visit_question');
    expect(
      rows.map(row => ({
        appointmentId: row.appointmentId,
        question: row.questionText,
      })),
    ).toEqual(question === undefined ? [] : [{ appointmentId, question }]);
  });
}
