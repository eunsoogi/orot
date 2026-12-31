import { createAgentMemory, listSavedMemories } from '@orot/agent-memory';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { processStatementMemoryJobs } from '../userStatementMemoryProcessing';
import { runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import { ensureStatementMemoryJobs } from '../../storage/userStatementMemoryJobs';
const model = { providerId: 'synthetic', modelId: 'model-a' };
const now = '2026-11-16T00:00:00.000Z';
async function fixture() {
  const f = createHealthEvidenceTestDatabase();
  await runMigrations(f.database);
  const storage = createConversationArtifactStorage(f.database);
  const lease = await storage.continuousSession(
    model,
    'session',
    now,
    new AbortController().signal,
  );
  const turn: ConversationArtifact = {
    ...model,
    id: 'turn',
    sessionId: lease.id,
    createdAt: now,
    status: 'complete',
    question: '저는 짧은 설명을 선호합니다',
    answer: 'Synthetic answer',
    sources: [],
  };
  return { ...f, storage, lease, turn };
}
test('a finished answer alone stores no memory, also one that an earlier version still had waiting', async () => {
  const f = await fixture();
  try {
    const storage = new SqlCipherAgentMemoryStorage(f.database);
    const memory = await createAgentMemory({
      storage,
      embedder: {
        embed: async texts => texts.map(() => new Float32Array([1, 0])),
      },
    });
    await f.storage.append(f.turn);
    await ensureStatementMemoryJobs(f.database);
    await processStatementMemoryJobs(f.database, memory);
    expect(await listSavedMemories(storage)).toEqual([]);
    await f.database.execute(
      "INSERT INTO user_statement_memory_jobs (source_kind, source_id) VALUES ('conversation_user_statement', ?)",
      [f.turn.id],
    );
    await processStatementMemoryJobs(f.database, memory);
    expect(await listSavedMemories(storage)).toEqual([]);
    expect(await f.storage.read(f.turn.id)).not.toBeNull();
    await memory.close();
  } finally {
    f.close();
  }
});
test('cancelled append and deleted continuous lease cannot recreate a turn', async () => {
  const f = await fixture();
  try {
    const abort = new AbortController();
    abort.abort();
    await expect(
      f.storage.append(f.turn, abort.signal, f.lease.version),
    ).rejects.toThrow();
    await f.storage.append(f.turn);
    await f.storage.deleteSession(f.lease.id);
    await expect(f.storage.append(f.turn)).rejects.toThrow();
    await expect(
      f.storage.continuousSession(
        model,
        'replacement',
        now,
        new AbortController().signal,
      ),
    ).rejects.toThrow();
  } finally {
    f.close();
  }
});
test('generation clear removes the continuous pointer', async () => {
  const f = await fixture();
  try {
    await f.storage.append(f.turn);
    await f.database.execute(
      'UPDATE conversation_artifact_generation SET generation = generation + 1 WHERE singleton = 1',
    );
    expect(
      (await f.database.execute('SELECT * FROM conversation_active_model'))
        .rows,
    ).toEqual([]);
    await expect(f.storage.append(f.turn)).rejects.toThrow();
  } finally {
    f.close();
  }
});
