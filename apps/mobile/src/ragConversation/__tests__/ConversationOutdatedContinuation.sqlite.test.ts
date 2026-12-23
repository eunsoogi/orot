import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { createConversationSessionOptions } from '../../aiFeatures/integration/conversationSessionOptions';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessions } from '../conversationSessions';
import { getRagConversationFailureCopy } from '../copy';
import { verifiedResumeJournalProvider } from '../testSupport/verifiedResumeJournalProvider';
import { verifiedResumeJournalRunner } from '../testSupport/verifiedResumeJournalRunner';

const question = '기록에 있는 지난주 측정값을 요약해 줘.';
const nextQuestion = '이전 측정값 요약을 한 문장으로 정리해 줘.';
const answer = '합성 측정 기록이 있어요.';
/** Far above a normal continuation, so only a repeating graph can reach it. */
const checkpointLimit = 40;

/** Real session, service, journal and graph checkpoints. Only the provider and the OS are synthetic. */
async function pausedConversation(remoteProcessing: boolean) {
  const f = await healthContextFixture(
    undefined,
    ':memory:',
    undefined,
    0,
    undefined,
    openSqliteTestDatabase,
  );
  const unrelated = healthObservation(
    'unrelated',
    'heart_rate',
    '2026-09-01T01:00:00Z',
  );
  await f.repository.put('health_observation', unrelated);
  const storage = createConversationArtifactStorage(f.database);
  const { selected, authorize } = publicEvidenceFixture();
  const descriptor = apiKeyProviders[0]!;
  const { calls, provider } = verifiedResumeJournalProvider({
    descriptor,
    candidate: answer,
    draft: '',
    rejectedCandidate: '',
    evidenceId: f.item.evidenceId,
  });
  const modelId = 'synthetic-resume-model';
  const selectedAi = async () => ({
    ...selected,
    selection: { providerId: descriptor.id, modelId },
    option: { ...selected.option, provider, modelId },
    provider,
    modelId,
    recipient: remoteProcessing ? descriptor.recipient : 'device',
    remoteProcessing,
  });
  const data = {
    ...localData([]).data,
    readHealthContext: f.read,
    openConversationArtifactStorage: async () => storage,
    conversationArtifactDiscovery: async () =>
      createConversationArtifactDiscovery({
        database: f.database,
        storage,
        registry: f.registry,
        data,
      }),
  };
  const ports = {
    selectedAi,
    registry: f.registry,
    loadLocalData: async () => data,
  };
  let phase: 'active' | 'background' = 'background';
  const sessions = createConversationSessions({
    ...createConversationSessionOptions(ports),
    execution: {
      currentPhase: () => phase,
      begin: async () => true,
      end: () => {},
      isActive: async () => true,
      protectedDataAvailable: async () => true,
      subscribe: () => () => {},
    },
  });
  const sendTurn = createRagConversationService({
    ...ports,
    consent: { authorize },
    queryConsent: { authorize: async () => 'authorized' },
    externalEvidence: { search: jest.fn() },
    ragRunner: verifiedResumeJournalRunner(f, async () => {}),
  });
  const send: typeof sendTurn = (prompt, history, signal, observer) =>
    sendTurn(prompt, history, signal, {
      ...observer,
      suppressContextualOpening: true,
    });
  await sessions.synchronizeModel();
  const id = sessions.getSnapshot().activeId;
  const session = () =>
    sessions.getSnapshot().sessions.find(row => row.id === id)!;
  let resume!: () => void;
  const paused = new Promise<void>(resolve => {
    const unsubscribe = sessions.subscribe(() => {
      const next = session().continueWorkflow;
      if (!next) return;
      unsubscribe();
      resume = next;
      resolve();
    });
  });
  const pending = sessions.sendPrompt(id, question, send);
  await Promise.race([
    paused,
    pending.then(() => {
      throw new Error('The turn finished without waiting for a decision.');
    }),
  ]);
  phase = 'active';
  const checkpoints = async () =>
    Number(
      (
        await f.database.execute(
          'SELECT COUNT(*) AS saved FROM langgraph_checkpoints',
        )
      ).rows[0]!.saved,
    );
  const before = await checkpoints();
  // An interactive answer has no step limit, so the database refuses a repeating graph here.
  await f.database.execute(`CREATE TEMP TRIGGER refuse_repeating_graph
    BEFORE INSERT ON main.langgraph_checkpoints
    WHEN (SELECT COUNT(*) FROM main.langgraph_checkpoints) >= ${before + checkpointLimit}
    BEGIN SELECT RAISE(ABORT, 'The workflow kept repeating a step.'); END`);
  return {
    ...f,
    storage,
    calls,
    session,
    checkpointsSincePause: async () => (await checkpoints()) - before,
    /** A later edit of a record that this answer never read. */
    editUnrelatedRecord: () =>
      f.repository.put('health_observation', {
        ...unrelated,
        ingestedAt: '2026-10-06T00:00:00Z',
      }),
    deleteUnrelatedRecord: () =>
      f.repository.delete('health_observation', 'unrelated'),
    changeCitedValue: () =>
      f.repository.put(
        'health_observation',
        JSON.parse(JSON.stringify(f.inside).replace(/72/g, '95')),
      ),
    deleteCitedRecord: () =>
      f.repository.delete('health_observation', 'inside'),
    async resume() {
      resume();
      await pending;
    },
    ask: (prompt: string) => sessions.sendPrompt(id, prompt, send),
    close() {
      sessions.dispose();
      f.close();
    },
  };
}

describe.each([
  { place: 'on-device', remoteProcessing: false },
  { place: 'cloud', remoteProcessing: true },
])(
  'an answer waiting for a decision ($place model)',
  ({ remoteProcessing }) => {
    test('ends with the outdated message after any stored record changed, then answers a new question', async () => {
      const f = await pausedConversation(remoteProcessing);
      try {
        expect(f.calls).toHaveLength(0);
        await f.editUnrelatedRecord();
        expect(
          (
            await f.database.execute(
              'SELECT DISTINCT status FROM conversation_operation_journal',
            )
          ).rows,
        ).toEqual([{ status: 'invalidated' }]);

        await f.resume();

        expect(f.calls).toHaveLength(0);
        expect(f.session().error).toBe(
          getRagConversationFailureCopy('stale_evidence'),
        );
        expect(await f.checkpointsSincePause()).toBe(1);

        await f.ask(nextQuestion);
        expect(f.calls).toHaveLength(1);
        expect(f.session().messages.at(-1)).toMatchObject({
          role: 'assistant',
          content: expect.stringContaining(answer),
        });
      } finally {
        f.close();
      }
    });

    // The evidence check before the graph refuses these, so no checkpoint is added.
    test.each([
      'changeCitedValue',
      'deleteCitedRecord',
      'deleteUnrelatedRecord',
    ] as const)(
      'says that the records changed after %s, without a model call',
      async change => {
        const f = await pausedConversation(remoteProcessing);
        try {
          await f[change]();
          await f.resume();
          expect(f.calls).toHaveLength(0);
          expect(f.session().error).toBe(
            getRagConversationFailureCopy('stale_evidence'),
          );
          expect(await f.checkpointsSincePause()).toBe(0);
          await f.ask(nextQuestion);
          expect(f.session().messages).toContainEqual(
            expect.objectContaining({ role: 'user', content: nextQuestion }),
          );
        } finally {
          f.close();
        }
      },
    );

    test('continues once when nothing changed', async () => {
      const f = await pausedConversation(remoteProcessing);
      try {
        await f.resume();
        expect(f.calls).toHaveLength(1);
        expect(f.session().messages.at(-1)).toMatchObject({
          role: 'assistant',
          content: expect.stringContaining(answer),
        });
      } finally {
        f.close();
      }
    });
  },
);
