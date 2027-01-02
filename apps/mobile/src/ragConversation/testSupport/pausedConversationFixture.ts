import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { createConversationSessionOptions } from '../../aiFeatures/integration/conversationSessionOptions';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { registerHealthContextEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import {
  healthContextFixture,
  window,
} from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { installFirstWriteSchema } from '../../storage/firstWriteSchema';
import { openLocalStorage } from '../../storage/secureDatabase';
import { createConversationSessions } from '../conversationSessions';
import { dailyReportQuestionFixture } from './dailyReportQuestionFixture';
import { verifiedResumeJournalProvider } from './verifiedResumeJournalProvider';
import { verifiedResumeJournalRunner } from './verifiedResumeJournalRunner';

const question = '기록에 있는 지난주 측정값을 요약해 줘.';
export const pausedAnswer = '합성 측정 기록이 있어요.';
/** Far above a normal continuation, so only a repeating graph can reach it. */
const checkpointLimit = 40;

/** Real session, service, journal and graph checkpoints. Only the provider and the OS are synthetic. */
export async function pausedConversationFixture(
  remoteProcessing: boolean,
  aboutDailyReport = false,
) {
  const f = await healthContextFixture(
    undefined,
    ':memory:',
    undefined,
    0,
    undefined,
    openSqliteTestDatabase,
  );
  // The app installs these tables and triggers at startup.
  await completeCanonicalLocalStorageSetup(
    f.database,
    f.repository,
    () => true,
  );
  await createConversationArtifactStorage(f.database).currentGeneration();
  // The setup leaves this part out for a database without an owner.
  await f.database.transaction(installFirstWriteSchema);
  const unrelated = healthObservation(
    'unrelated',
    'heart_rate',
    '2026-09-01T01:00:00Z',
  );
  await f.repository.put('health_observation', unrelated);
  let readsFail = false;
  let duringWorkflow: (() => Promise<unknown>) | undefined;
  const read: typeof f.read = async (...input) => {
    // Continue activates the request, so a later read belongs to the workflow.
    if (duringWorkflow && (await requestStatus()) === 'active') {
      const change = duringWorkflow;
      duringWorkflow = undefined;
      await change();
    }
    if (readsFail) throw new Error('Synthetic storage read failure.');
    return f.read(...input);
  };
  const scope = {
    kind: 'health_context_period',
    version: 1,
    topic: 'measurements',
    window,
  } as const;
  const item = registerHealthContextEvidence({
    registry: f.registry,
    read,
    report: await f.read(window, ['measurements']),
    scope,
  });
  const requestStatus = async () =>
    (await f.database.execute('SELECT status FROM conversation_requests'))
      .rows[0]?.status;
  jest.mocked(openLocalStorage).mockImplementation(async () => {
    if (readsFail) throw new Error('Synthetic storage read failure.');
    return f.repository;
  });
  const dailyReport = await dailyReportQuestionFixture(f, () => readsFail);
  const storage = createConversationArtifactStorage(f.database);
  const { selected, authorize } = publicEvidenceFixture();
  const descriptor = apiKeyProviders[0]!;
  const { calls, provider } = verifiedResumeJournalProvider({
    descriptor,
    candidate: pausedAnswer,
    draft: '',
    rejectedCandidate: '',
    evidenceId: item.evidenceId,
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
    readHealthContext: read,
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
    ragRunner: verifiedResumeJournalRunner({ ...f, item }),
    resolveDailyReport: dailyReport.resolve,
  });
  const send: typeof sendTurn = (prompt, history, signal, observer) =>
    sendTurn(
      prompt,
      history,
      signal,
      { ...observer, suppressContextualOpening: true },
      aboutDailyReport && prompt === question ? dailyReport.entry : undefined,
    );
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
    /** One claim proves that the workflow itself noticed the change. */
    claims: async () =>
      (
        await f.database.execute(
          'SELECT attempt FROM conversation_workflow_resumes',
        )
      ).rows[0]?.attempt,
    /** A later edit of a record that this answer never read. */
    editUnrelatedRecord: () =>
      f.repository.put('health_observation', {
        ...unrelated,
        ingestedAt: '2026-10-06T00:00:00Z',
      }),
    addRecord: () =>
      f.repository.put(
        'health_observation',
        JSON.parse(JSON.stringify(f.inside).replace(/"inside"/g, '"added"')),
      ),
    deleteUnrelatedRecord: () =>
      f.repository.delete('health_observation', 'unrelated'),
    changeCitedValue: () =>
      f.repository.put(
        'health_observation',
        JSON.parse(JSON.stringify(f.inside).replace(/72/g, '95')),
      ),
    deleteCitedRecord: () =>
      f.repository.delete('health_observation', 'inside'),
    /** The model input and results that would continue the answer. */
    storedWork: async () =>
      (
        await f.database.execute(
          `SELECT input AS stored FROM conversation_operation_journal WHERE input IS NOT NULL
          UNION ALL SELECT result FROM conversation_operation_journal WHERE result IS NOT NULL
          UNION ALL SELECT payload FROM conversation_cold_resumes`,
        )
      ).rows,
    /** A newer version of the report marks the version in this conversation as invalid. */
    replaceReport: dailyReport.replace,
    /** Runs once, at the first read after the saved wait was claimed. */
    duringWorkflow: (change: () => Promise<unknown>) => {
      duringWorkflow = change;
    },
    /** Nothing changes; storage only refuses to answer. */
    failReads: async () => {
      readsFail = true;
    },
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
