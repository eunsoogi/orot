/** Visit cards of a conversation whose database file was closed and opened
 * again. Synthetic records only; the turns are written and the questions are
 * saved by the code of the app, over native ports that a host has not. */
import {
  withReopenableDatabase,
  type ReopenableFixture,
} from '../../../test-support/withMigratedDatabase';
import { createBoundedVisitQuestionChunkBuilder } from '../../agent/visitQuestions/boundedEvidenceChunks';
import { prepareVisitQuestionContext } from '../../agent/visitQuestions/evidenceService';
import { saveReviewedVisitQuestions } from '../../agent/visitQuestions/persistence';
import {
  appointment,
  candidate,
  now,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { prepareConversationVisitRetention } from '../../aiFeatures/integration/prepareConversationVisitRetention';
import { generatedVisitFixtureResult } from '../../aiFeatures/integration/testSupport/expectPreparedVisitDisplayParity';
import {
  putVisitRecords,
  visitTurnLaunch,
} from '../../aiFeatures/integration/testSupport/storedVisitTurn';
import { createVisitQuestionSourceService } from '../../aiFeatures/integration/visitQuestionSourceRegistration';
import { saveVisitQuestionRoute } from '../../aiFeatures/integration/visitQuestionsRouteSave';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { t } from '../../i18n';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { createInlineVisitReview } from '../../nextVisitQuestions/inlineVisitReview';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';

export type VisitLaunch = ReturnType<typeof visitTurnLaunch>;
export const readySentence = t('visitQuestions.conversation.answer.ready');
/** Without digits: a number in a question must be in its cited record. */
export const cardQuestion = (id: string, part = 1) =>
  `합성 기록 ${id} ${part === 1 ? '가' : '나'} 항목을 진료에서 어떻게 볼까요?`;
export const cardRequest = (id: string) => `진료 질문 요청 ${id}`;

/** What a generation gives for one card with two questions. */
export async function visitCardResult(launch: VisitLaunch, id: string) {
  const base = generatedVisitFixtureResult();
  const parts = [1, 2];
  const ids = parts.map(part => `question-${id}-${part}`);
  const questions = parts.map(part => ({
    ...candidate,
    questionText: cardQuestion(id, part),
  }));
  const result = {
    ...base,
    review: createInlineVisitReview(`session:${id}`, [], questions, [], () =>
      ids.shift()!,
    ),
  } as typeof base;
  return {
    result,
    candidateOf: (answer: string, question = cardRequest(id)) =>
      prepareConversationVisitRetention({
        result,
        question,
        answer,
        loadLocalData: async () => launch.data,
        registry: launch.registry,
        registerSource: createVisitQuestionSourceService(
          launch.registry,
          async () => launch.data,
        ).registerVisitQuestionSource,
      })(new AbortController().signal),
  };
}

/** Writes one finished visit answer the way a send does. */
export async function writeVisitCard(
  launch: VisitLaunch,
  id: string,
  minute: number,
  answer = readySentence,
  sessionId = 'session',
) {
  const createdAt = new Date(Date.parse(now) + minute * 60_000).toISOString();
  const { candidateOf } = await visitCardResult(launch, id);
  const prepared = await candidateOf(answer);
  await launch.storage.startRequest({
    id,
    sessionId,
    sessionVersion: 0,
    question: prepared.question,
    createdAt,
  });
  await launch.storage.append({
    id,
    sessionId,
    createdAt,
    status: 'complete',
    ...prepared,
  });
}

/** Lets the card read the storage of this launch. The calling test mocks
 * `openSavedGeneratedReportReferences`. */
export function useLaunchStorage({ storage }: VisitLaunch) {
  jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
    ...withUnownedBookmarkCatalogFixture(storage),
    isCurrentDatabase: () => true,
  });
}

/** Stores cards, closes the file and opens it again as a new launch. */
export const reopenedVisitCards = (
  write: readonly string[] | ((launch: VisitLaunch) => Promise<unknown>),
  check: (
    launch: VisitLaunch,
    connection: ReopenableFixture,
  ) => Promise<unknown>,
) =>
  withReopenableDatabase(async connection => {
    await putVisitRecords(connection.database);
    const first = visitTurnLaunch(connection.database);
    if (typeof write === 'function') await write(first);
    else
      for (const [index, id] of write.entries())
        await writeVisitCard(first, id, index);
    connection.reopen();
    const launch = visitTurnLaunch(connection.database);
    useLaunchStorage(launch);
    await check(launch, connection);
  });

type SaveInput = Parameters<typeof saveVisitQuestionRoute>[0];
/** The save of the app. Only the native ports of its context are replaced. */
export const saveVisitQuestions = (
  { database, records, registry }: VisitLaunch,
  input: Pick<SaveInput, 'questions'> & Partial<SaveInput>,
) =>
  saveVisitQuestionRoute(
    {
      appointment,
      expectedSavedQuestions: [],
      caveats: [],
      resolveSource: registry.resolve.bind(registry),
      ...input,
    },
    async () => ({
      async prepareUpcomingVisitQuestionContext(options) {
        const visit = (await records.get('appointment', appointment.id))!;
        const prepared = await prepareVisitQuestionContext({
          ...options,
          repository: records,
          queryService: {
            queryNextConfirmedCalendarAppointment: async () => ({
              status: 'available',
              appointment: visit,
            }),
            searchMemory: async () => ({
              status: 'available',
              hits: [],
              limit: 3,
            }),
          },
          rag: { index: jest.fn(), search: jest.fn(async () => []) },
          buildChunks: createBoundedVisitQuestionChunkBuilder(async () =>
            createLocalEvidenceData(database),
          ),
        } as never);
        if (prepared.status !== 'ready') return prepared as never;
        return {
          ...prepared,
          saveReviewedQuestions: (
            questions: never,
            expectedSavedQuestions: never,
            generationCaveats: never,
            generationQuestionIds: never,
            generationNotices: never,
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
              repository: records,
              now,
            }),
        } as never;
      },
    }),
  );

/** Saves the stored questions with these numbers, as they are stored. */
export async function saveStoredQuestions(
  launch: VisitLaunch,
  id: string,
  parts: readonly number[],
) {
  const row = (await launch.rows()).find(item => item.id === id)!;
  const { candidates } = JSON.parse(row.result_json as string).visitQuestions;
  const { refused } = await saveVisitQuestions(launch, {
    questions: parts.map(part => candidates[part - 1]),
  });
  expect(refused).toEqual([]);
}
