import { createAgentMemory, listSavedMemories } from '@orot/agent-memory';
import { createLocalRecordQueryService } from '@orot/agent-runtime';
import {
  createLocalRecordQueryRepository,
  localConversationMemoryIdPrefix,
  runMigrations,
} from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import {
  providerVisibleMemoryReader,
  providerVisiblePersistedMemory,
  providerVisibleAgentMemory,
} from '../providerVisibleMemory';
import { mapMemoryHitToVisitQuestionEvidence } from '../../agent/visitQuestions/evidence';

it('reads a migrated note by its durable key even if its provenance names another source', async () => {
  const f = createHealthEvidenceTestDatabase();
  const storage = new SqlCipherAgentMemoryStorage(f.database);
  const embedder = {
    embed: async (texts: string[]) => texts.map(() => new Float32Array([1, 0])),
  };
  const memoryKey =
    'manual-history-memory:' +
    localConversationMemoryIdPrefix +
    'synthetic-key';
  const marker = 'Synthetic migrated note';
  await runMigrations(f.database);
  let memory = await createAgentMemory({ storage, embedder });
  try {
    await memory.remember({
      memoryKey,
      text: marker,
      kind: 'reviewed_interaction',
      provenance: {
        sourceIds: ['synthetic-other-source'],
        reviewState: 'human_reviewed',
      },
    });
    await memory.close();
    memory = await createAgentMemory({ storage, embedder });
    expect(
      (await storage.listRecords()).filter(providerVisiblePersistedMemory),
    ).toHaveLength(1);
    expect((await listSavedMemories(storage))[0].text).toBe(marker);
    expect(
      await providerVisibleAgentMemory(memory).getByKey(memoryKey),
    ).toMatchObject({ memoryKey, text: marker });
    const repo = createLocalRecordQueryRepository(f.database);
    const raw = await createLocalRecordQueryService(repo, memory).searchMemory(
      marker,
    );
    expect(raw.hits[0]).toMatchObject({ memoryKey, text: marker });
    const guarded = await createLocalRecordQueryService(
      repo,
      providerVisibleMemoryReader(memory),
    ).searchMemory(marker);
    expect({
      genericHits: guarded.hits.map(hit => hit.text),
      visitItems: raw.hits.map(
        hit => mapMemoryHitToVisitQuestionEvidence(hit)?.item.content ?? null,
      ),
    }).toEqual({ genericHits: [marker], visitItems: [marker] });
  } finally {
    await memory.close();
    f.close();
  }
});
