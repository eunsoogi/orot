import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { providerSuccess } from '@orot/model-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { SqlDatabase } from '@orot/storage';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { runRagConversationTurn } from '../../../ragConversation/service';
import type { RagConversationObserver } from '../../../ragConversation/service';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { localData } from '../testSupport/featureServiceFixtures';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { loadConversationHistory } from '../conversationHistorySources';

/** The service with one saved turn as history. It holds the transfer question
 * of the given model call until `release`. */
async function heldAtConsent(database: SqlDatabase, call: number) {
  const storage = createConversationArtifactStorage(database);
  await storage.createSession('session', await storage.currentGeneration());
  await storage.append({
    id: 'turn',
    sessionId: 'session',
    createdAt: '2026-10-05T00:00:00.000Z',
    providerId: 'provider',
    modelId: 'model',
    status: 'complete',
    question: 'SYNTHETIC_QUESTION',
    answer: 'SYNTHETIC_PRIVATE_HISTORY',
    sources: [],
    citations: [],
  });
  const registry = new LocalEvidenceReferenceRegistry();
  const data = Object.assign(localData([]).data, {
    openConversationArtifactStorage: async () => storage,
    conversationArtifactDiscovery: async (r: LocalEvidenceReferenceRegistry) =>
      createConversationArtifactDiscovery({
        database,
        storage,
        data,
        registry: r,
      }),
  });
  const fixture = publicEvidenceFixture();
  await loadConversationHistory({
    messages: [],
    session: { id: 'session', version: 0 },
    retainedHistory: [{ id: 'turn', question: 'SYNTHETIC_QUESTION' }],
    data,
    registry,
    signal: new AbortController().signal,
  });
  let release!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>(resolve => {
    entered = resolve;
  });
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  let consentCount = 0;
  fixture.authorize.mockImplementation(async () => {
    if (++consentCount === call) {
      entered();
      await gate;
    }
    return 'authorized';
  });
  const generate = jest.fn(async (_request: LanguageModelRequest) => {
    if (call === 2 && generate.mock.calls.length === 1)
      return providerSuccess({
        text: '',
        toolCalls: [
          {
            id: 'search',
            name: 'local-personal-records',
            arguments: { query: 'synthetic' },
          },
        ],
        finishReason: 'tool_calls' as const,
      });
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: { answerKind: 'conversation', answer: '확인했어요.' },
        citations: [],
      }),
      toolCalls: [],
      finishReason: 'complete' as const,
    });
  });
  const provider = {
    ...fixture.selected.provider,
    searchPublicWeb: undefined,
  };
  const send = createRagConversationService({
    consent: fixture.consent,
    queryConsent: { authorize: async () => 'authorized' },
    externalEvidence: { search: jest.fn() },
    loadLocalData: async () => data,
    selectedAi: async () => ({
      ...fixture.selected,
      provider: {
        ...provider,
        generate,
        capabilities: {
          ...provider.capabilities,
          streaming: false,
          toolCalling: call === 2,
          structuredOutput: false,
        },
      },
    }),
    registry,
    ragRunner: runRagConversationTurn,
  });
  const ask = (
    question: string,
    signal?: AbortSignal,
    observer?: RagConversationObserver,
  ) =>
    send(
      question,
      [],
      signal,
      {
        ...observer,
        retentionSession: { id: 'session', version: 0 },
        retainedHistory: [{ id: 'turn', question: 'SYNTHETIC_QUESTION' }],
      },
      { intent: 'possibilities', entryKey: 'entry' },
    );
  return { storage, ask, asked: ready, release, generate };
}

test.each([1, 2])(
  'an earlier answer edited before call %s leaves the request with the history it read',
  async call => {
    await withMigratedDatabase(async db => {
      const { storage, ask, asked, release, generate } = await heldAtConsent(
        db.database,
        call,
      );
      const pending = ask('지난 답을 이어서 알려 주세요');
      const start = await Promise.race([
        asked.then(() => 'consent'),
        pending.then(outcome => JSON.stringify(outcome)),
      ]);
      expect(start).toBe('consent');
      const original = await storage.read('turn');
      if (!original) throw new Error('Missing synthetic turn');
      await db.database.execute(
        'UPDATE conversation_artifacts SET result_json = ? WHERE id = ?',
        [
          JSON.stringify({ ...original, answer: 'REVISED_SYNTHETIC_HISTORY' }),
          'turn',
        ],
      );
      release();
      await expect(pending).resolves.toMatchObject({ status: 'answer' });
      const sent = JSON.stringify(generate.mock.calls);
      expect(sent).toContain('SYNTHETIC_PRIVATE_HISTORY');
      expect(sent).not.toContain('REVISED_SYNTHETIC_HISTORY');
      expect(generate).toHaveBeenCalledTimes(call);
    });
  },
);

test('a conversation deleted while the transfer question waits sends nothing', async () => {
  await withMigratedDatabase(async db => {
    const { storage, ask, asked, release, generate } = await heldAtConsent(
      db.database,
      1,
    );
    let id = 0;
    const store = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => `id-${++id}`,
        now: () => '2026-10-05T00:00:00.000Z',
      }),
      restoreSession: async () => [],
    });
    store.setDraft(1, '지난 답을 이어서 알려 주세요');
    const running = store.send(1, (question, _history, signal, observer) =>
      ask(question, signal, observer),
    );
    await asked;
    await store.remove(1);
    release();
    await running;
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(generate).not.toHaveBeenCalled();
    expect(store.getSnapshot().sessions.some(({ id: s }) => s === 1)).toBe(
      false,
    );
  });
});
