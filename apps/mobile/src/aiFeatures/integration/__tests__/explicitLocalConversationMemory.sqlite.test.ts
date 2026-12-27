import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { createAgentMemory, listSavedMemories } from '@orot/agent-memory';
import {
  createManualHistoryRepository,
  isLocalConversationMemoryId,
} from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { processStatementMemoryJobs } from '../../../memory/userStatementMemoryProcessing';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import type { AiFeatureLocalData } from '../localData';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { buildMemoryEvidence } from '../memoryEvidence';

// Exact existing native owner remains independently owned by other tests. The
// explicit local route must not reach it or either generation entry point.
jest.mock('../conversationNativeSelectionWitness', () => ({
  captureNativeConversationSelectionWitness: jest.fn(),
}));

const question = '기억해 줘: 라일락 프로젝트의 데모는 매주 금요일이에요.';
const note = '라일락 프로젝트의 데모는 매주 금요일이에요.';
const observer = {
  inputOrigin: 'composer' as const,
  retentionSession: { id: 'synthetic-session', version: 4 },
  retentionRequestId: 'synthetic-request',
};
const signal = new AbortController().signal;
const localSave = {
  requestId: observer.retentionRequestId,
  sessionId: observer.retentionSession.id,
  sessionVersion: observer.retentionSession.version,
  question,
  localOnly: true as const,
};

async function setup() {
  const f = await openMigratedConnection(createHealthEvidenceTestDatabase());

  await f.database.execute(
    'CREATE TABLE conversation_artifact_sessions (id TEXT PRIMARY KEY, version INTEGER, hidden INTEGER)',
  );
  await f.database.execute(
    'CREATE TABLE conversation_requests (id TEXT PRIMARY KEY, session_id TEXT, session_version INTEGER, question TEXT, status TEXT)',
  );
  await f.database.execute(
    'INSERT INTO conversation_artifact_sessions VALUES (?, 4, 0)',
    [observer.retentionSession.id],
  );
  await f.database.execute(
    "INSERT INTO conversation_requests VALUES (?, ?, 4, ?, 'active')",
    [observer.retentionRequestId, observer.retentionSession.id, question],
  );
  const save = jest.fn((input, active: AbortSignal) =>
    saveConversationHealthHistory(f.database, input, active),
  );
  const load = jest.fn(
    async () =>
      ({ saveConversationHistory: save }) as unknown as AiFeatureLocalData,
  );
  return { ...f, load, save };
}

it('saves an ordinary typed memory once, reopens and is read by a lookup, and never becomes health evidence', async () => {
  const f = await setup();
  const run = () => f.save(localSave, signal);
  try {
    const id = await run();
    expect(await run()).toBe(id);
    const notes = createManualHistoryRepository(f.database);
    const reopened = createManualHistoryRepository(f.database);
    const [saved] = await reopened.list({ search: '라일락' });
    expect(saved.id).toBe(id);
    expect(saved.details).toBe(note);
    expect(isLocalConversationMemoryId(saved.id)).toBe(true);
    expect(await notes.listEvidence()).toEqual([]);
    expect(await notes.getEvidence(saved.id)).toBeNull();
    const storage = new SqlCipherAgentMemoryStorage(f.database);
    const memory = await createAgentMemory({
      storage,
      embedder: {
        embed: async texts => texts.map(() => new Float32Array([1, 0])),
      },
    });
    await processStatementMemoryJobs(f.database, memory);
    expect((await memory.recall('라일락')).map(record => record.text)).toEqual([
      expect.stringContaining(note),
    ]);
    const records = await storage.listRecords();
    expect(
      (
        await buildMemoryEvidence({
          records,
          storage,
          registry: new LocalEvidenceReferenceRegistry(),
        })
      ).items.map(item => item.content),
    ).toEqual([expect.stringContaining(note)]);
    expect(
      await listSavedMemories(new SqlCipherAgentMemoryStorage(f.database)),
    ).toHaveLength(1);
    const corrected = await notes.correct(saved.id, {
      kind: 'note',
      title: 'Corrected',
      details: 'A new local plan.',
      effectiveDate: { status: 'unknown' },
    });
    expect(isLocalConversationMemoryId(corrected.id)).toBe(true);
    expect(await notes.listEvidence()).toEqual([]);
    expect(await notes.delete(corrected.id)).toBe(true);
    expect(await notes.list()).toEqual([]);
    await expect(run()).rejects.toThrow('removed');
    expect(await listSavedMemories(storage)).toEqual([]);
    await memory.close();
  } finally {
    f.close();
  }
});

it('a typed command goes to the selected model and is never saved on the way', async () => {
  const f = await setup();
  const downstream = jest.fn(async () => ({
    status: 'failure' as const,
    kind: 'consent_required' as const,
  }));
  const select = jest.fn();
  const authorize = jest.fn();
  try {
    const { sendRagMessage } = createConversationSummaryIntegration({
      consent: { authorize },
      dependencies: {},
      loadData: f.load,
      selectedAi: select,
      registry: new LocalEvidenceReferenceRegistry(),
      sendRagMessage: downstream,
      loadSavedVisitQuestions: jest.fn(),
    });
    const outcome = await sendRagMessage(question, [], signal, observer, {
      intent: 'possibilities',
      entryKey: 'synthetic-possibilities',
    });
    expect(outcome).toEqual({ status: 'failure', kind: 'consent_required' });
    // The possibility entry on screen does not bind a memory command.
    expect(downstream).toHaveBeenCalledWith(question, [], signal, {
      ...observer,
      memoryCommand: true,
      suppressContextualOpening: true,
    });
    expect(select).not.toHaveBeenCalled();
    expect(authorize).not.toHaveBeenCalled();
    expect(await createManualHistoryRepository(f.database).list()).toEqual([]);
  } finally {
    f.close();
  }
});

it('cancellation after the final source read but before commit leaves no local entry', async () => {
  const f = await setup();
  const cancel = new AbortController();
  const real = f.database.transaction.bind(f.database);
  let sourceReads = 0;
  jest.spyOn(f.database, 'transaction').mockImplementation(operation =>
    real(tx =>
      operation({
        commit: () => tx.commit(),
        rollback: () => tx.rollback(),
        async execute(sql, parameters) {
          const result = await tx.execute(sql, parameters);
          if (
            sql.startsWith('SELECT r.question, r.status') &&
            ++sourceReads === 2
          )
            cancel.abort();
          return result;
        },
      }),
    ),
  );
  try {
    await expect(f.save(localSave, cancel.signal)).rejects.toThrow('cancelled');
    expect(sourceReads).toBe(2);
    expect(await createManualHistoryRepository(f.database).list()).toEqual([]);
  } finally {
    f.close();
  }
});
