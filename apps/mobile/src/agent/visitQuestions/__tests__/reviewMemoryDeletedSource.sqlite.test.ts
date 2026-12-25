import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { removeLocalSourceWithMemory } from '../../../memory/removeSourceWithMemory';
import {
  audioSource,
  transcriptSegment,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../../aiFeatures/integration/evidenceUtils';
import { createLocalE5RagService } from '../../../rag/localE5RagService';
import { setupConversationArtifactSchema } from '../../../storage/conversationArtifactSchema';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { visitQuestionRemovalsSettled } from '../../../storage/visitQuestionRemovalLog';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import {
  addedQuestion,
  edited,
  everyRead,
  pastRecord,
  usable,
  withReviewMemory,
  wording,
  type ReviewMemoryScene,
} from '../testSupport/reviewMemoryScene';

jest.mock('../../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

/** The deletion that the person starts in the app. */
async function deleteSource(s: ReviewMemoryScene, id: string) {
  jest.mocked(openLocalStorage).mockResolvedValue(s.records);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(s.database);
  jest.mocked(createLocalE5RagService).mockReturnValue({
    prepare: async () => {},
    deleteChunks: async () => {},
  } as never);
  await removeLocalSourceWithMemory(id, s.memory);
  // A list that is being read meanwhile would be read again.
  await visitQuestionRemovalsSettled();
}
const createdAt = '2026-10-05T00:00:00.000Z';
const allTexts = async (s: ReviewMemoryScene) =>
  JSON.stringify(await s.aiReads());

test('a question whose source was deleted does not keep a new one out of the memory', async () => {
  await withReviewMemory('excerpt', async s => {
    await deleteSource(s, 'source-a');
    expect(await s.aiReads()).toEqual(everyRead());
    const [kept] = await s.questionRows();

    const saved = await s.save([...(await s.reopen()), addedQuestion]);
    expect(saved.memoryStatus).toBe('saved');
    expect(saved.questions).toHaveLength(2);
    expect(await s.questionRows()).toContainEqual(kept);
    expect(await s.aiReads()).toEqual(everyRead('v4'));
    const [memory] = (await s.stored()).slice(-1);
    expect(JSON.stringify(memory)).not.toContain('source-a');
    expect(memory!.meta.provenance).toMatchObject({
      sourceReferences: [{ kind: 'visit_question', id: 'added-question' }],
    });

    // An edit of the question of the deleted source reaches no memory either.
    const again = await s.save(edited(await s.reopen(), 1));
    expect(again.memoryStatus).toBe('saved');
    expect(await s.aiReads()).toEqual(everyRead('v4'));
    expect(await s.listed()).toEqual(
      expect.arrayContaining([pastRecord('v0'), usable('v4')]),
    );
    expect(await s.listed()).toHaveLength(2);
    expect(s.errors).toEqual([]);
  });
});

test('nothing is left to retry when every question lost its source', async () => {
  await withReviewMemory('excerpt', async s => {
    await deleteSource(s, 'source-a');
    const saved = await s.save(edited(await s.reopen(), 1));
    expect(saved.memoryStatus).toBe('saved');
    expect(await s.aiReads()).toEqual(everyRead());
    expect(await s.listed()).toEqual([pastRecord('v0')]);
  });
});

test('a period question is remembered beside one whose source was deleted', async () => {
  await withReviewMemory('period', async s => {
    await s.put({
      ...{ id: 'second', position: 2, questionText: wording(2) },
      ...{ evidenceSpanIds: ['source-a-span'], ...s.over('source-a') },
    });
    await s.save(await s.reopen());
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    await deleteSource(s, 'source-a');
    const saved = await s.save(edited(await s.reopen(), 1));
    expect(saved.memoryStatus).toBe('saved');
    expect(await s.aiReads()).toEqual(everyRead('v1'));
  });
});

/** A saved AI answer that a question rests on. */
async function savedAnswer(s: ReviewMemoryScene) {
  await s.database.transaction(setupConversationArtifactSchema);
  const storage = createConversationArtifactStorage(s.database);
  await storage.createSession('session', await storage.currentGeneration());
  const id = 'synthetic-answer';
  const turn = { id, sessionId: 'session', question: '합성 물음', createdAt };
  await storage.startRequest({ ...turn, sessionVersion: 0 });
  await storage.append({
    ...turn,
    answer: '합성 답',
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
    status: 'complete',
    sources: [],
    citations: [],
  });
  return {
    ...{ kind: 'generated_conversation', type: 'conversation_turn', id },
    revision: fingerprint(await storage.read(id)),
  };
}

test('a memory over an earlier AI result may leave out only such a question', async () => {
  await withReviewMemory('excerpt', async s => {
    await s.put({
      ...{ id: 'second', position: 2, questionText: wording(2) },
      generatedArtifactSources: [await savedAnswer(s)],
    });
    // As a question that was saved before reviews were stamped.
    await s.database.execute(
      "DELETE FROM visit_period_policy WHERE question_id = 'second'",
    );
    const whole = await s.save(await s.reopen());
    expect([whole.memoryStatus, s.errors]).toEqual(['saved', []]);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));

    await deleteSource(s, 'source-a');
    const partial = await s.save(await s.reopen());
    expect([partial.memoryStatus, s.errors]).toEqual(['saved', []]);
    expect(await s.aiReads()).toEqual(everyRead('v2'));
    const { rows } = await s.database.execute(
      'SELECT parents_json FROM memory_non_period_visit_attestation ORDER BY rowid DESC',
    );
    expect(JSON.parse(String(rows[0]?.parents_json))).toEqual([
      expect.objectContaining({ id: 'second' }),
    ]);

    // Once that answer is closed as well, nothing is left to remember.
    await s.database.execute(
      "INSERT INTO agent_memory_removed_sources VALUES ('generated-artifact:generated_conversation:synthetic-answer')",
    );
    const none = await s.save(edited(await s.reopen(), 1));
    expect([none.memoryStatus, s.errors]).toEqual(['saved', []]);
    expect(await s.aiReads()).toEqual(everyRead());
  });
});

test('only a question whose sources are gone leaves the memory of the visit', async () => {
  await withReviewMemory('sources without excerpt', async s => {
    // An Apple Health record names the outside sample, not a stored row.
    const [observation] = await s.records.list('health_observation');
    await s.records.put('health_observation', {
      ...observation!,
      id: 'imported-reading',
      provenance: { ...observation!.provenance, sourceRecordIds: ['a', 'b'] },
    } as never);
    await s.put({
      ...{ id: 'second', position: 2, questionText: wording(2) },
      ...s.over('b'),
    });
    await s.save(await s.reopen());
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));

    await s.records.delete('health_observation', 'imported-reading');
    const saved = await s.save(await s.reopen());
    expect(saved.memoryStatus).toBe('saved');
    expect(await s.aiReads()).toEqual(everyRead('v0'));
    expect(await allTexts(s)).not.toContain('v2');
  });
});

test('a question over a replaced transcript revision leaves only itself out', async () => {
  await withReviewMemory('no citation', async s => {
    await s.records.put('source_record', audioSource('recording'));
    const segment = transcriptSegment('recording');
    await s.records.transcripts.append([segment]);
    await s.put({
      ...{ id: 'second', position: 2, questionText: wording(2) },
      ...s.over(segment.id),
    });
    await s.save(await s.reopen());
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    await s.records.transcripts.correct(segment.id, '고친 합성 글', createdAt);
    const saved = await s.save(edited(await s.reopen(), 1));
    expect(saved.memoryStatus).toBe('saved');
    expect(await s.aiReads()).toEqual(everyRead('v1'));
  });
});
