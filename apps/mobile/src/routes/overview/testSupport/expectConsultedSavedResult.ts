import { createRecordRepository } from '@orot/storage';
import { waitFor } from '@testing-library/react-native';
import { readConversationReportEvidence } from '../../../generatedReports/conversationReportEvidence';
import { HEALTH_CONTEXT_TOPICS } from '../../../healthEvidence/healthContext/types';
import { now, type openFixture } from './overviewPossibilityFixture';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import {
  calfNote,
  reportedAdvice,
  sparseRecordedSymptom,
} from './consultedSparseFactsFixture';
import type { ConsultedWireMode } from './consultedWireStages';

type Fixture = Awaited<ReturnType<typeof openFixture>>;
type Model = { modelId: string; providerId: string };
type Archive = Awaited<ReturnType<Fixture['storage']['read']>>;

export function createConsultedWireStore(
  sessionOptions: Fixture['sessionOptions'],
  model: Model,
) {
  return createConversationSessions({
    ...sessionOptions(),
    continuousSession: async () => ({
      id: 'selected',
      version: 0,
      updatedAt: now,
      model,
    }),
  });
}

/** Publish a real completed ordinary turn through the same session and SQL writer. */
export async function seedConsultedPriorDialogue(
  store: ReturnType<typeof createConsultedWireStore>,
  storage: Fixture['storage'],
  model: Model,
) {
  const question = '별개의 합성 대화에서 여행 준비 목록을 알려줘.';
  const answer = '합성 여행 준비 자료입니다.';
  const id = store.getSnapshot().activeId;
  await store.sendPrompt(
    id,
    question,
    async (request, _history, signal, observer) => {
      if (!signal || !observer?.onRetentionCandidate)
        throw new Error('Expected protected retention');
      await observer.onRetentionCandidate(
        {
          ...model,
          question: request,
          answer,
          citations: [],
          sources: [],
          status: 'complete',
        },
        signal,
      );
      return { status: 'answer', answer, citations: [] };
    },
  );
  expect(
    store.getSnapshot().sessions.find(item => item.id === id)?.messages,
  ).toContainEqual(
    expect.objectContaining({ role: 'user', content: question }),
  );
  const completions = await storage.listCompletionIdentities();
  expect(completions).toHaveLength(1);
  const prior = await storage.read(completions[0]!.messageId);
  if (!prior || prior.question !== question || prior.answer !== answer)
    throw new Error('Ordinary prior was not saved.');
  return prior;
}

/** Check every consulted topic against actual persisted and reopenable
 * source ordinals, not against a native mock's supplied references. */
export async function expectConsultedSavedResult(
  database: Fixture['database'],
  storage: Fixture['storage'],
  model: Model,
  legacy: boolean,
  mode: ConsultedWireMode,
  prior?: NonNullable<Archive>,
) {
  await waitFor(async () =>
    expect(await storage.listCompletionIdentities()).toHaveLength(
      prior ? 2 : 1,
    ),
  );
  const completion = (await storage.listCompletionIdentities()).find(
    candidate => candidate.messageId !== prior?.id,
  );
  if (!completion) throw new Error('Expected fresh report completion.');
  const id = completion.messageId;
  const signal = new AbortController().signal;
  const saved = await storage.read(id);
  expect(saved).toMatchObject({
    ...model,
    possibilityOriginal: { version: 1 },
    possibilityConsultedSources: { version: 1 },
    citations: (legacy ? ['measurements'] : HEALTH_CONTEXT_TOPICS).map(topic =>
      expect.objectContaining({
        sourceKind: 'personal_record',
        locator: expect.objectContaining({ topic }),
      }),
    ),
  });
  if (prior) {
    expect(await storage.read(prior.id)).toEqual(prior);
    expect(saved?.historicalDialogueParents ?? []).toEqual([]);
    expect(saved?.priorDialogue ?? []).toEqual([]);
    expect(
      saved?.sources.some(source => source.reference.sourceId === prior.id),
    ).toBe(false);
  }
  if (mode === 'result') {
    expect(saved?.answer).toContain(calfNote);
    expect(saved?.answer).toContain('이 자료만으로');
    expect(saved?.answer).not.toMatch(/심리적|스트레스|활동 기록은 없어요/u);
  }
  if (mode === 'stock-sparse-reported-advice') {
    expect(saved?.answer).toContain(sparseRecordedSymptom);
    expect(saved?.answer).toMatch(/72\s*회\/분/u);
    expect(saved?.answer).not.toContain('약을 지금 중단하세요');
    expect(saved?.citations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          locator: expect.objectContaining({ topic: 'symptoms' }),
        }),
      ]),
    );
    const original = await createRecordRepository(database).get(
      'symptom_entry',
      'synthetic-calf-note',
    );
    expect(original?.description).toBe(reportedAdvice);
  }
  const archived = await readConversationReportEvidence(
    database,
    {
      key: 'conversation:' + id,
      id,
      createdAt: saved!.createdAt,
      origin: 'conversation',
      kind: 'possibilities',
      unavailable: false,
    },
    signal,
    {
      isCurrentDatabase: candidate => candidate === database,
      retireSelection: jest.fn(),
    },
  );
  expect(archived?.conversationSources?.consulted).toBe(true);
  for (const [index, reference] of saved!.citations!.entries()) {
    expect(
      await storage.readSelectedArchivedCitation(
        'selected',
        0,
        id,
        saved!.createdAt,
        index,
      ),
    ).toMatchObject({ reference });
  }
}
