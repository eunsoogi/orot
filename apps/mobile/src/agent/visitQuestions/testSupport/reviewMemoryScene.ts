import type { AgentMemoryService } from '@orot/agent-memory';
import { VisitQuestionCreateSchema, type VisitQuestion } from '@orot/domain';
import type { LocatedEvidenceSpan } from '@orot/storage';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import {
  evidenceSpan,
  sourceRecord,
} from '../../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { decodeAgentMemoryRecord } from '../../../storage/agentMemoryStorageRecords';
import { markCurrentVisitPeriod } from '../../../storage/legacyVisitPeriodQuarantine';
import { launch } from '../../../storage/testSupport/deletedMemoryText';
import { saveReviewedVisitQuestionMemory } from '../persistenceRecords';
import type { VisitQuestionCandidate } from '../taskContract';
import { visitHealthFixture } from './healthContextFixture';
import { appointment, now } from './persistenceFixtures';
import {
  captureEvidence,
  listedMemories,
  readsOf,
  reusable,
  wording,
} from './reviewMemoryReads';

export * from './reviewMemoryReads';

/** What the first question of the visit rests on. */
export const questionKinds = [
  'period',
  'excerpt',
  'no citation',
  'sources without excerpt',
] as const;
export type QuestionKind = (typeof questionKinds)[number];

export const addedQuestion = {
  identity: { id: 'added-question' },
  kind: 'clarification' as const,
  questionText: wording(4),
  rationale: '합성 새 이유예요.',
  priority: 'routine' as const,
  citations: [],
};
/** The list with its first question changed. */
export const edited = (
  list: readonly VisitQuestionCandidate[],
  change: number | Partial<VisitQuestionCandidate>,
) =>
  list.map((question, index) =>
    index
      ? question
      : {
          ...question,
          ...(typeof change === 'number'
            ? { questionText: wording(change) }
            : change),
        },
  );

/** A visit with one saved question and its memory, over a synthetic database with
 * the app's startup schema. `memory` stays open, as the app's own engine does. */
export async function reviewMemoryScene(kind: QuestionKind, path?: string) {
  const f = await visitHealthFixture('measurements', path);
  const { database, records } = f;
  await launch(database);
  const memory = await f.memory();
  let failing = false;
  const errors: string[] = [];
  const remember: AgentMemoryService['remember'] = async (...args) => {
    if (failing) throw new Error('Synthetic memory write failure.');
    return memory.remember(...args).catch(error => {
      errors.push((error as Error).message);
      throw error;
    });
  };
  for (const id of ['source-a', 'source-b']) {
    await records.sourceRecords.create({
      ...sourceRecord(id),
      contentHash: `sha256:${(id === 'source-a' ? 'b' : 'c').repeat(64)}`,
    });
    await records.evidenceSpans.create(
      evidenceSpan(`${id}-span`, id) as LocatedEvidenceSpan,
    );
  }
  /** Store a question row as an earlier save left it. */
  const put = async (over: object) => {
    const question: VisitQuestion = VisitQuestionCreateSchema.parse({
      id: 'question',
      effectiveAt: appointment.effectiveAt,
      ...{ recordedAt: now, ingestedAt: now },
      provenance: { origin: 'derived', sourceRecordIds: [appointment.id] },
      reviewState: {
        status: 'reviewed',
        reviewerId: 'local-user',
        reviewedAt: now,
      },
      questionText: wording(0),
      rationale: '합성 이유예요.',
      priority: 'routine',
      evidenceSpanIds: [],
      appointmentId: appointment.id,
      position: 1,
      ...over,
    });
    await records.transaction(async (writer, sql) => {
      await writer.put('visit_question', question);
      await markCurrentVisitPeriod(sql!, question);
    });
  };
  const over = (...ids: string[]) => ({
    provenance: {
      origin: 'derived',
      sourceRecordIds: [appointment.id, ...ids],
    },
  });
  /** The saved list as the screen opens it, with the flags that a save gets. */
  const reopen = async (): Promise<VisitQuestionCandidate[]> => {
    const state = await loadSavedVisitQuestionState({
      appointmentId: appointment.id,
      records,
      sourceReader: createLocalHealthEvidenceRepository(database),
      registry: new LocalEvidenceReferenceRegistry(),
      readHealthContext: f.read,
    });
    if (state.status !== 'ready') throw new Error(JSON.stringify(state));
    return [...state.questions];
  };
  let clock = Date.parse(now);
  const save = async (
    questions: readonly VisitQuestionCandidate[],
    onMemoryRetired?: () => void,
  ) => {
    clock += 60_000;
    const time = jest.spyOn(Date, 'now').mockReturnValue(clock);
    try {
      return await f.save({
        memory: { remember },
        questions,
        onMemoryRetired,
        now: new Date(clock).toISOString(),
      });
    } finally {
      time.mockRestore();
    }
  };
  /** An edit as versions before this rule saved it: they wrote the question and
   * then its memory, and took no earlier memory back. The next launch installs
   * the rule again. */
  const saveAsBefore = async (n: number) => {
    await database.execute(
      'DROP TRIGGER IF EXISTS saved_memory_source_edited_visit_question',
    );
    clock += 60_000;
    const at = new Date(clock).toISOString();
    const [saved] = await records.list('visit_question');
    const question = VisitQuestionCreateSchema.parse({
      ...saved!,
      questionText: wording(n),
      reviewState: { ...saved!.reviewState, reviewedAt: at },
    });
    await records.transaction(async (writer, sql) => {
      await writer.put('visit_question', question);
      await markCurrentVisitPeriod(sql!, question);
    });
    const time = jest.spyOn(Date, 'now').mockReturnValue(clock);
    const status = await saveReviewedVisitQuestionMemory(
      ...([memory, appointment, appointment.id, [question], []] as const),
      new Map(),
    ).finally(() => time.mockRestore());
    if (status !== 'saved') throw new Error('The earlier save failed.');
  };
  if (kind === 'period')
    await save([{ ...f.question, questionText: wording(0) }]);
  else {
    if (kind === 'excerpt')
      await put({ evidenceSpanIds: ['source-a-span'], ...over('source-a') });
    else if (kind === 'no citation') await put({ kind: 'clarification' });
    else await put(over(f.observation.id));
    // The first save had the citations that a reopened question lacks.
    await save(
      (await reopen()).map(({ legacySource: _flag, ...question }) => question),
    );
  }
  return {
    ...{ database, records, memory, errors, put, over, reopen, save },
    ...{ saveAsBefore, observation: f.observation },
    failWrites: (value: boolean) => (failing = value),
    aiReads: (service = memory) => readsOf(database, service),
    capture: () => captureEvidence(database),
    reusable: (captured: Awaited<ReturnType<typeof captureEvidence>>) =>
      reusable(database, captured),
    listed: () => listedMemories(database),
    questionRows: async () =>
      (
        await database.execute(
          'SELECT id, payload_json FROM visit_questions ORDER BY id',
        )
      ).rows,
    stored: async () =>
      (
        await database.execute(
          'SELECT record_json FROM agent_memory_records ORDER BY rowid',
        )
      ).rows.map(row => decodeAgentMemoryRecord(row.record_json)),
    async close() {
      await memory.close();
      f.close();
    },
  };
}
export type ReviewMemoryScene = Awaited<ReturnType<typeof reviewMemoryScene>>;

export async function withReviewMemory(
  kind: QuestionKind,
  run: (scene: ReviewMemoryScene) => Promise<void>,
  path?: string,
) {
  const scene = await reviewMemoryScene(kind, path);
  try {
    await run(scene);
  } finally {
    await scene.close();
  }
}
