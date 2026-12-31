import { settingsOnlyConsent } from './settingsOnlyConsent';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { EvidenceBatch } from '@orot/agent-runtime';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { closeLocalAgentMemory } from '../../../memory/localAgentMemory';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { visitReplyCard } from '../../../routes/overview/testSupport/overviewVisitReplyCard';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import * as secureDatabase from '../../../storage/secureDatabase';
import { captureConversationToolSources } from '../captureConversationToolSources';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { openAiFeatureLocalData, type AiFeatureLocalData } from '../localData';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { createVisitQuestionFeatureServices } from '../visitQuestionFeatureServices';

const create = 'overview-artifact-visit-questions-create';
export type VisitHealth = Awaited<ReturnType<typeof visitHealthFixture>>;

/** The seeded records behind the guard that the app puts on its database. */
export function guardedVisitHealth(
  seeded: VisitHealth,
  opened: SqlDatabase = seeded.database,
): VisitHealth {
  const database = guardedNativeDatabase(opened);
  const records = createRecordRepository(database);
  return { ...seeded, database, records } as VisitHealth;
}

/** One launch of the app: its own stores, registry and mounted card. */
export async function launchVisitCard(
  health: VisitHealth,
  storage: ReturnType<typeof createConversationArtifactStorage>,
  selectedAi: never,
  createId: () => string,
  /** Runs after each page of earlier results and returns what the run gets. */
  onPage?: (page: EvidenceBatch) => EvidenceBatch | Promise<EvidenceBatch>,
) {
  const { database, records } = health;
  const ports = jest.mocked(secureDatabase);
  ports.openLocalStorage.mockResolvedValue(records as never);
  ports.openLocalAgentMemoryDatabase.mockResolvedValue(database as never);
  ports.isCurrentLocalRecordRepository.mockImplementation(
    owner => (owner as unknown) === records,
  );
  ports.isCurrentLocalAgentMemoryDatabase.mockImplementation(
    owner => (owner as unknown) === database,
  );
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
    generatedArtifactTools: async (...args) => {
      const offered = await features.generatedArtifactTools(...args);
      // The stock offers stay untouched unless a test changes a page.
      if (!onPage) return offered;
      const tools = offered.tools.map(tool =>
        tool.id !== appDataReads.conversation
          ? tool
          : {
              ...tool,
              search: async (...request: Parameters<typeof tool.search>) => {
                const page = await tool.search(...request);
                return 'status' in page ? page : onPage(page);
              },
            },
      );
      return { ...offered, tools };
    },
    registerSource: features.registerVisitQuestionSource,
  });
  const store = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId,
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
        consent: settingsOnlyConsent(),
      });
      return outcome;
    },
  })(store);
  return {
    async press() {
      outcome = undefined;
      const ready = () => expect(screen.getByTestId(create)).toBeEnabled();
      await waitFor(ready, { timeout: 8000 });
      await act(async () => {
        await fireEvent.press(screen.getByTestId(create));
        await waitFor(() => expect(outcome).toBeDefined(), { timeout: 20_000 });
        await waitFor(ready, { timeout: 8000 });
      });
      return outcome!;
    },
    async leave() {
      await view.unmount();
      store.dispose();
      await closeLocalAgentMemory();
    },
  };
}
