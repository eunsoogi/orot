import {
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
} from '@orot/storage';
import { createAgentMemory } from '@orot/agent-memory';
import type { EvidenceReference } from '@orot/agent-runtime';
import { prepareVisitQuestionContext } from '../../agent/visitQuestions/evidenceService';
import { saveReviewedVisitQuestions } from '../../agent/visitQuestions/persistence';
import {
  appointment as base,
  candidate,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { saveVisitQuestionRoute } from '../../aiFeatures/integration/visitQuestionsRouteSave';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import type { withSavedReports } from './savedReportsOverOneRecord';

export type Opened = Pick<
  Parameters<Parameters<typeof withSavedReports>[1]>[0],
  'database' | 'repository' | 'data'
>;
type ToSave = Readonly<{
  id: string;
  /** What the question cites, as a model got it. */
  source: EvidenceReference & { readonly content: string };
  beforeWrite?: () => Promise<unknown>;
  /** An earlier build did not store what a generation cited. */
  earlierBuild?: boolean;
  resolveSource?: (
    reference: EvidenceReference,
  ) => EvidenceReference | undefined;
  validate?: (
    reference: EvidenceReference,
    until: AbortSignal,
  ) => Promise<boolean>;
}>;
const { signal } = new AbortController();
export const visit = (id: string) => ({
  ...{ ...base, id, effectiveAt: '2099-11-01T09:00:00+09:00' },
  calendarEventSnapshot: {
    ...{
      ...base.calendarEventSnapshot!,
      occurrenceDate: '2099-11-01T00:00:00Z',
    },
  },
});

const nextQuestion = (id: string) => ({
  ...{ ...candidate, identity: { id } },
  questionText: `${id} 기록을 진료에서 어떻게 확인하면 좋을까요?`,
});

export const openMemory = (database: Opened['database']) =>
  createAgentMemory({
    storage: new SqlCipherAgentMemoryStorage(database),
    embedder: { embed: async texts => texts.map(() => Float32Array.of(1, 0)) },
  });

/** Save a question for one visit, by the way that the app saves reviewed ones.
 * `beforeWrite` runs after the last check. */
export async function saveQuestion(
  { repository, data, database }: Opened,
  {
    id,
    source,
    beforeWrite,
    earlierBuild,
    resolveSource = one => one,
    validate,
  }: ToSave,
) {
  const memory = await openMemory(database);
  const appointment = visit(`visit-of-${id}`);
  await repository.put('appointment', appointment);
  const outcome = await saveVisitQuestionRoute(
    {
      ...{ appointment, caveats: [], expectedSavedQuestions: [] },
      ...(!earlierBuild && {
        generationMetadata: { caveats: [], questionIds: [id] },
      }),
      questions: [{ ...nextQuestion(id), citations: [source] }],
      resolveSource,
      validateGeneratedArtifact: validate,
    } as never,
    (async () => ({
      async prepareUpcomingVisitQuestionContext(options: { now: string }) {
        const prepared = await prepareVisitQuestionContext({
          ...{ ...options, repository },
          readHealthContext: data.readHealthContext,
          resolveHealthContextWindow: data.resolveHealthContextWindow,
          buildChunks: async (
            _: unknown,
            { identities = [] }: { identities?: never[] } = {},
          ) => (identities.length ? data.loadCurrentChunks(identities) : []),
          queryService: {
            queryNextConfirmedCalendarAppointment: async () => ({
              ...{ status: 'available', appointment },
            }),
            searchMemory: async () => ({
              ...{ status: 'available', hits: [], limit: 3 },
            }),
          },
          rag: { index: async () => {}, search: async () => [] },
        } as never);
        if (prepared.status !== 'ready') return prepared;
        return {
          ...prepared,
          saveReviewedQuestions: (
            ...[questions, expected, generationCaveats, ids]: never[]
          ) =>
            saveReviewedVisitQuestions({
              ...{
                questions: questions!,
                expectedSavedQuestions: expected!,
                repository,
              },
              ...{ appointmentId: appointment.id, now: options.now, memory },
              ...{ generationCaveats, generationQuestionIds: ids },
              expectedAppointmentRevision: prepared.appointmentRevision,
              evidence: prepared.evidence,
              async revalidateEvidence(...args) {
                const valid = await prepared.revalidateEvidence(...args);
                await beforeWrite?.();
                return valid;
              },
            }),
        };
      },
    })) as never,
  );
  await memory.close();
  const row = await repository.get('visit_question', id);
  return row ? 'saved' : outcome.refused!.map(({ reason }) => reason).join();
}

export async function answerQuestion({ database }: Opened, id: string) {
  await createVisitQuestionRecordRepository(database, {
    clock: () => '2026-10-07T00:00:00Z',
  }).saveManual({
    ...{ appointmentId: `visit-of-${id}`, questionId: id },
    expectedQuestionRevision: (await readVisitQuestionRevision(database, id))!,
    answer: 'Synthetic answer',
  });
}

export const everyReader = [
  ...['the saved list for a model', 'search candidates'],
  ...['the inventory', "the person's own answer", 'the memory of the visit'],
];

/** Which readers of a model, tool or search give this question or its answer. */
export async function readersOf(opened: Opened, id: string) {
  const { database, repository, data } = opened;
  const evidence = createLocalHealthEvidenceRepository(database);
  const load = async (currentEvidenceOnly?: true) => {
    const state = await loadSavedVisitQuestionState({
      ...{ appointmentId: `visit-of-${id}`, records: repository, data },
      ...{ sourceReader: evidence, currentEvidenceOnly },
      registry: new LocalEvidenceReferenceRegistry(),
    });
    return state.status === 'ready' && state.questions.length === 1;
  };
  // The screen shows the question whatever happened to its sources.
  expect(await load()).toBe(true);
  const { candidates } = await createLocalEvidenceData(database).readCandidates(
    `${id} 진료`,
    signal,
  );
  const { records } = await evidence.readInventory();
  const given = [
    await load(true),
    candidates.some(entry => entry.record.id === id),
    records.some(entry => entry.record.id === id),
    records.some(
      entry =>
        entry.kind === 'visit_question_record' &&
        entry.record.questionId === id,
    ),
    (await new SqlCipherAgentMemoryStorage(database).listRecords()).some(
      ({ text }) => text.includes(nextQuestion(id).questionText),
    ),
  ];
  return everyReader.filter((_, index) => given[index]);
}
