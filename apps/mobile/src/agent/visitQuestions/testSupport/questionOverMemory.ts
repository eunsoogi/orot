import type { AgentMemoryInput } from '@orot/agent-memory';
import {
  VisitQuestionCreateSchema,
  type VisitQuestionCreate,
} from '@orot/domain';
import { conversationStatementMemory } from '../../../memory/userStatementMemory';
import {
  mapMemoryHitToVisitQuestionEvidence,
  visitQuestionCitationKey,
} from '../evidence';
import {
  createReviewedVisitQuestionRecord,
  saveReviewedVisitQuestionMemory,
} from '../persistenceRecords';
import { visitQuestionMemorySnapshot } from '../visitQuestionMemorySnapshot';
import { visitHealthFixture } from './healthContextFixture';
import { appointment, citation, now } from './persistenceFixtures';
import { refusals, type Results } from './refusedReferences';
import { wording, type ReviewMemoryScene } from './reviewMemoryScene';

/** The visit whose review memory is cited. */
const earlier = { ...appointment, id: 'earlier-appointment' };

/** A question saved with `citations`, as the app writes it. */
function saved(
  visit: typeof appointment,
  id: string,
  citations: ReturnType<typeof evidence>[],
) {
  return createReviewedVisitQuestionRecord({
    ...{ appointment: visit, appointmentId: visit.id, position: 2, now },
    question: {
      ...{ identity: { id }, questionText: wording(2) },
      ...{ rationale: '합성 이유예요.', priority: 'routine' },
      citations: citations.map(({ item }) => item),
    },
    metadataByCitation: new Map(
      citations.map(({ item, metadata }) => [
        visitQuestionCitationKey(item),
        metadata,
      ]),
    ),
  });
}
type Stored = Awaited<ReturnType<typeof remember>>;
const evidence = ({ id, text, createdAt, meta }: Stored) =>
  mapMemoryHitToVisitQuestionEvidence({
    ...{ id, text, createdAt },
    ...(meta as Pick<
      AgentMemoryInput,
      'memoryKey' | 'kind' | 'importance' | 'provenance'
    >),
  })!;
/** A record without an excerpt that the question cites itself. */
const record = (id: string): ReturnType<typeof evidence> => ({
  item: { ...citation, sourceId: id, evidenceId: id },
  metadata: {
    sourceRecordIds: [id],
    sourceRecordRevisions: [],
    sourceDates: [],
  },
});

/** Write a memory as the app does, and read back what was stored. */
async function remember(
  s: ReviewMemoryScene,
  input: Omit<AgentMemoryInput, 'importance'>,
) {
  const id = await s.memory.remember({ ...input, importance: 0.6 });
  return (await s.stored()).find(record => record.id === id)!;
}
/** The review memory of the earlier visit, over one question. */
async function review(s: ReviewMemoryScene, sources: object) {
  await s.records.put('appointment', earlier);
  const question = {
    ...saved(earlier, 'earlier-question', []),
    ...sources,
  } as VisitQuestionCreate;
  await s.put(question);
  const { sourceIds } = visitQuestionMemorySnapshot([question]);
  return remember(s, {
    ...{ text: 'Synthetic review', kind: 'reviewed_interaction' },
    memoryKey: `visit-question-review:${earlier.id}`,
    provenance: {
      sourceIds,
      sourceReferences: [{ kind: 'visit_question', id: question.id }],
      reviewState: 'human_reviewed',
    },
  });
}
const label = { revision: 'synthetic', occurredAt: now, label: 'Synthetic' };
const meal = (s: ReviewMemoryScene) =>
  s.database.execute(
    "INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json) VALUES ('meal', ?, '2026-10-07', ?, '{}')",
    [now, now],
  );
const reply = `photo-reply:${'a'.repeat(32)}`;
const photo = (f: Results) =>
  f.db.execute(
    "INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES (?, 'selected', ?, 'Synthetic')",
    [reply, now],
  );
const over = (s: ReviewMemoryScene, id: string, kind: string) =>
  remember(s, {
    ...{ memoryKey: 'cited', text: 'Synthetic', kind: 'task_context' },
    provenance: {
      sourceIds: [id],
      sourceReferences: [{ kind, id }],
      reviewState: 'human_reviewed',
    },
  });

/** Every kind of memory that a question can cite, over a source still stored. */
export const citedMemories = {
  'a statement of the person': async (s, f) => {
    const question = '저는 아침마다 계단을 오르면 숨이 차요.';
    await f.save('statement', { sources: [], citations: [] });
    await f.db.execute(
      "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.question', ?) WHERE id = 'statement'",
      [question],
    );
    const turn = await f.storage.read('statement');
    return remember(s, conversationStatementMemory({ ...turn!, question })!);
  },
  'a review over an AI answer': async (s, f) =>
    review(s, await refusals['an AI answer that was deleted']!.cite(s, f)),
  'a review over a health period': async s => {
    const f = await visitHealthFixture('measurements');
    const source = f.item && f.prepared.evidence.metadataByCitation;
    f.close();
    const healthContextSource = [...source.values()].find(
      entry => entry.healthContextSource,
    )?.healthContextSource;
    return review(s, { healthContextSources: [healthContextSource] });
  },
  'a review over a meal': async s => {
    await meal(s);
    return review(s, {
      conversationSources: [{ ...label, kind: 'meal_record', id: 'meal' }],
    });
  },
  'a review over a photo': async (s, f) => {
    await photo(f);
    return review(s, {
      conversationSources: [
        {
          ...{ ...label, kind: 'conversation_photo', id: `${reply}#1` },
          observation: 'Synthetic photo',
        },
      ],
    });
  },
  'a meal itself': async s => {
    await meal(s);
    return over(s, 'meal', 'meal_record');
  },
  'a photo itself': async (s, f) => {
    await photo(f);
    return over(s, `${reply}#1`, 'conversation_photo');
  },
} satisfies Record<
  string,
  (s: ReviewMemoryScene, f: Results) => Promise<Stored>
>;
export type CitedMemory = keyof typeof citedMemories;

/** How the question names the memory: as saved now, or by an earlier build. */
export const links = ['now', 'in its generation', 'nowhere'] as const;
const digest = 'a'.repeat(64);

/** Save a second question of the visit that cites this memory and `records`. It
 * has no excerpt, as every question that only cites a memory. */
export async function saveQuestionOver(
  s: ReviewMemoryScene,
  f: Results,
  kind: CitedMemory,
  link: (typeof links)[number] = 'now',
  records: readonly string[] = [],
) {
  const memory = await citedMemories[kind](s, f);
  const { citedMemoryIds, ...question } = saved(appointment, 'second', [
    evidence(memory),
    ...records.map(record),
  ]);
  expect(question.evidenceSpanIds).toEqual([]);
  expect(citedMemoryIds).toEqual([memory.id]);
  const source = {
    ...{ sourceKind: 'reviewed_memory', sourceId: memory.id },
    evidenceId: memory.id,
    ...{ sourceDigest: digest, evidenceDigest: digest },
  };
  await s.put({
    ...question,
    ...(link === 'now' && { citedMemoryIds }),
    ...(link === 'in its generation' && {
      generation: { version: 1, caveats: [], sources: [source] },
    }),
  });
  // The memory of a first save, which has just looked up every source.
  const questions = (await s.records.list('visit_question'))
    .filter(row => row.appointmentId === appointment.id)
    .map(row => VisitQuestionCreateSchema.parse(row))
    .sort((a, b) => a.position - b.position);
  expect(
    await saveReviewedVisitQuestionMemory(
      ...([s.memory, appointment, appointment.id, questions, []] as const),
      new Map(),
    ),
  ).toBe('saved');
  return memory.id;
}
