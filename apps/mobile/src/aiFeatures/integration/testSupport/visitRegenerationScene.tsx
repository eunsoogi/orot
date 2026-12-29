import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { closeLocalAgentMemory } from '../../../memory/localAgentMemory';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { visitReplyCard } from '../../../routes/overview/testSupport/overviewVisitReplyCard';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import type { VisitModelKind } from '../../../routes/overview/testSupport/syntheticVisitReplies';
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
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import { scriptedModel, selectedModel } from './visitRegenerationModel';
import { seedVisitRegenerationRecords } from './visitRegenerationRecords';

const create = 'overview-artifact-visit-questions-create';
type Health = Awaited<ReturnType<typeof visitHealthFixture>>;

/** One launch of the app: its own stores, registry and mounted card. */
async function launch(
  health: Health,
  storage: ReturnType<typeof createConversationArtifactStorage>,
  selectedAi: never,
  createId: () => string,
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
    generatedArtifactTools: features.generatedArtifactTools,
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

/** The real At a Glance card, workflow, tools and save over one SQLite file.
 * Only the model replies, the meal grant and the photo description are
 * synthetic. `reopen` closes the file and starts the app again. */
export async function openVisitRegenerationScene(
  kind: VisitModelKind,
  file: string,
) {
  const seeded = await visitHealthFixture('sleep', file);
  const guard = (database: SqlDatabase): Health => {
    const guarded = guardedNativeDatabase(database);
    return {
      ...seeded,
      database: guarded,
      records: createRecordRepository(guarded),
    } as Health;
  };
  let health = guard(seeded.database);
  let close = () => seeded.close();
  let storage = createConversationArtifactStorage(health.database);
  await seedVisitRegenerationRecords(health.database, storage);
  jest
    .spyOn(defaultVisitQuestionRouteOperations, 'save')
    .mockImplementation(input =>
      saveVisitQuestionRoute(input, async () =>
        jest.requireActual('../../../agent/visitQuestions/localContext'),
      ),
    );
  installExecutionPhases();
  let ids = 0;
  const createId = () => `visit-${++ids}`;
  const model = scriptedModel();
  let beforeAnswer: (() => Promise<unknown>) | undefined;
  const selected = selectedModel(kind, model, () => beforeAnswer?.());
  let app = await launch(health, storage, selected, createId);
  const leave = async () => {
    await app.leave();
    close();
  };
  return {
    get database() {
      return health.database;
    },
    get storage() {
      return storage;
    },
    records: () => health.records,
    saved: () => health.records.list('visit_question'),
    /** Presses the button once. `during` runs before the final model call. */
    async generate(tag: string, during?: () => Promise<unknown>) {
      model.start(tag);
      let pending = during;
      beforeAnswer =
        during &&
        (async () => {
          if (model.earlierRead() < 1) return;
          const change = pending;
          pending = undefined;
          await change?.();
        });
      const outcome = await app.press();
      return { outcome, earlierRead: model.earlierRead() };
    },
    async save(texts: readonly string[]) {
      for (const text of texts) {
        const index = [...Array(12).keys()].find(
          i =>
            screen.queryByTestId(`next-visit-question-preview-${i}`)?.props
              .children === text,
        );
        await fireEvent.press(
          screen.getByTestId(`inline-visit-select-${index}`),
        );
      }
      await waitFor(() =>
        expect(screen.getByTestId('inline-visit-save')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('inline-visit-save'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(3000);
      });
    },
    async reopen() {
      await leave();
      const again = openSqliteTestDatabase(file);
      close = () => again.close();
      health = guard(again.database);
      storage = createConversationArtifactStorage(health.database);
      app = await launch(health, storage, selected, createId);
    },
    close: leave,
  };
}
