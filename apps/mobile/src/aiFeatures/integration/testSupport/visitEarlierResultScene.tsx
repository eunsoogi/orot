import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { EvidenceBatch } from '@orot/agent-runtime';
import { createRecordRepository } from '@orot/storage';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { closeLocalAgentMemory } from '../../../memory/localAgentMemory';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { visitReplyCard } from '../../../routes/overview/testSupport/overviewVisitReplyCard';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import {
  syntheticVisitProvider,
  visitModelId,
  type SyntheticVisitReply,
  type VisitModelKind,
} from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import * as secureDatabase from '../../../storage/secureDatabase';
import { captureConversationToolSources } from '../captureConversationToolSources';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { openAiFeatureLocalData, type AiFeatureLocalData } from '../localData';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { createVisitQuestionFeatureServices } from '../visitQuestionFeatureServices';
import { visitEarlierResultModel } from './visitEarlierResultModel';
import { seedVisitRows, type VisitRows } from './visitEarlierResultRecords';

type Storage = ReturnType<typeof createConversationArtifactStorage>;

function selectedModel(
  kind: VisitModelKind,
  model: ReturnType<typeof visitEarlierResultModel>,
) {
  const local = kind === 'on-device';
  const provider = syntheticVisitProvider(kind, model.reply);
  return {
    status: 'ready',
    provider,
    modelId: visitModelId,
    selection: { providerId: provider.id, modelId: visitModelId },
    recipient: local ? 'on-device' : 'Synthetic',
    remoteProcessing: !local,
    option: {
      provider,
      modelId: visitModelId,
      displayName: 'Synthetic',
      privacyBoundary: local ? 'on-device' : 'selected-context-remote',
      availability: { status: 'available' },
      contextWindowTokens: local ? 8192 : 200_000,
      ...(local ? { nativeContextAdmission: true } : {}),
    },
  } as never;
}

/** Presses the real At a Glance button over SQLite rows and returns what the
 * person sees. Only model replies, the meal grant and the photo description
 * are synthetic. */
export async function createVisitQuestionsBesideEarlierResults(input: {
  readonly model: VisitModelKind;
  readonly rows: VisitRows;
  readonly saved?: boolean;
  /** Pages of the list that the model reads. All of them by default. */
  readonly pages?: number;
  /** Replaces the drafted questions as the last reply. */
  readonly answer?: SyntheticVisitReply;
  /** Runs after each page was read and returns what the run receives. */
  readonly onPage?: (
    page: EvidenceBatch,
    storage: Storage,
  ) => EvidenceBatch | Promise<EvidenceBatch>;
}) {
  const { onPage, rows } = input;
  const seeded = await visitHealthFixture('sleep');
  const database = guardedNativeDatabase(seeded.database);
  const records = createRecordRepository(database);
  const health = { ...seeded, database, records } as typeof seeded;
  const ports = jest.mocked(secureDatabase);
  ports.openLocalStorage.mockResolvedValue(records as never);
  ports.openLocalAgentMemoryDatabase.mockResolvedValue(database as never);
  // A cache of the previous test must not count as current.
  ports.isCurrentLocalRecordRepository.mockImplementation(
    owner => (owner as unknown) === records,
  );
  ports.isCurrentLocalAgentMemoryDatabase.mockImplementation(
    owner => (owner as unknown) === database,
  );
  const storage = createConversationArtifactStorage(database);
  await seedVisitRows(database, storage, rows);
  if (input.saved) await seeded.save();
  const savedBefore = await records.list('visit_question');

  const registry = new LocalEvidenceReferenceRegistry();
  const loadLocalData = async (): Promise<AiFeatureLocalData> => {
    const data = await openAiFeatureLocalData();
    return {
      ...data,
      openConversationArtifactStorage: async () => storage,
      conversationArtifactDiscovery: async owner =>
        createConversationArtifactDiscovery({
          database,
          storage,
          registry: owner,
          data,
        }),
    };
  };
  const loadSaved = async (appointmentId: string) => {
    const data = await loadLocalData();
    return loadSavedVisitQuestionState({
      appointmentId,
      records,
      registry,
      data,
      sourceReader: data.repository,
      readHealthContext: data.readHealthContext,
    });
  };
  const features = createVisitQuestionFeatureServices({
    loadLocalData,
    privateLocalData: loadLocalData,
    registry,
  });
  const runTurn = createConversationVisitTurn({
    loadLocalData,
    registry,
    loadSaved,
    registerSource: features.registerVisitQuestionSource,
    // The stock offers stay untouched unless a test changes what a page says.
    generatedArtifactTools: async (...args) => {
      const offered = await features.generatedArtifactTools(...args);
      if (!onPage) return offered;
      const tools = offered.tools.map(tool =>
        tool.id !== appDataReads.conversation
          ? tool
          : {
              ...tool,
              search: async (...request: Parameters<typeof tool.search>) => {
                const page = await tool.search(...request);
                return 'status' in page ? page : onPage(page, storage);
              },
            },
      );
      return { ...offered, tools };
    },
  });
  const model = visitEarlierResultModel(
    rows,
    input.pages ?? Math.ceil(rows.earlier / 8),
    input.answer,
  );
  const selectedAi = selectedModel(input.model, model);
  installExecutionPhases();
  let ids = 0;
  const store = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `visit-${++ids}`,
      now: () => now,
      captureToolSources: async (event, sessionId) =>
        captureConversationToolSources(event, registry, storage, sessionId),
    }),
  });
  let outcome: RagConversationOutcome | undefined;
  const view = await visitReplyCard(health, {
    services: { ...features, resolveSource: registry.resolve.bind(registry) },
    loadSaved,
    prepare: async (question, _history, signal, observer, context) => {
      outcome = await runTurn({
        question,
        signal: signal!,
        observer,
        context,
        resolveSelectedAi: async () => selectedAi,
        confirmConsent: async () => true,
      });
      return outcome;
    },
  })(store);
  try {
    const create = 'overview-artifact-visit-questions-create';
    const ready = () => expect(screen.getByTestId(create)).toBeEnabled();
    await waitFor(ready, { timeout: 8000 });
    await act(async () => {
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(() => expect(outcome).toBeDefined(), { timeout: 20_000 });
      await waitFor(ready, { timeout: 8000 });
    });
    // Read before the card unmounts.
    const card = JSON.stringify(screen.toJSON());
    expect(await records.list('visit_question')).toEqual(savedBefore);
    return { outcome: outcome!, card, unread: model.unread() };
  } finally {
    await view.unmount();
    store.dispose();
    await closeLocalAgentMemory();
    seeded.close();
  }
}

/** For each new question, how many earlier results it was made beside. */
export function earlierResultsBesideDrafts(outcome: RagConversationOutcome) {
  if (outcome.status !== 'answer') throw new Error(JSON.stringify(outcome));
  return outcome
    .visitQuestions!.review.items.filter(item => item.origin !== 'saved')
    .map(item => item.question.generatedArtifactContext?.length ?? 0);
}
