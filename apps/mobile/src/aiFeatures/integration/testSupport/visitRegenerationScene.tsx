import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { visitConversationToolId } from '../../../agent/visitQuestions/conversationEvidenceTool';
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
import { questions } from '../../../routes/overview/testSupport/visitReplyScripts';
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
import {
  earlierResult,
  earlierResultWord,
  seedVisitRegenerationRecords,
  visitRegenerationMeals,
  visitRegenerationPhoto,
} from './visitRegenerationRecords';

const create = 'overview-artifact-visit-questions-create';
type Health = Awaited<ReturnType<typeof visitHealthFixture>>;

/** What the model answers: one question for each kind of evidence. */
export const regeneratedQuestions = (tag: string) => ({
  earlier: `수면 기록과 이전 정리는 진료에서 어떻게 확인할까요${tag}?`,
  meal: `${visitRegenerationMeals[0]} 식사는 진료에서 어떻게 이야기할까요${tag}?`,
  photo: `손등 사진은 진료에서 어떻게 보여 드릴까요${tag}?`,
});

const plain = (sent: string) => sent.replace(/\\+"/gu, '"');

/** The alias of the evidence row that holds `text`: rows list their ID first. */
function aliasOf(sent: string, text: string) {
  const at = sent.lastIndexOf(text);
  const alias = sent
    .slice(0, Math.max(at, 0))
    .match(/"evidence-\d+"/gu)
    ?.at(-1);
  if (!alias) throw new Error(`${text} was not sent to the model.`);
  return JSON.parse(alias) as string;
}

function answer(sent: string, tag: string): SyntheticVisitReply {
  const text = regeneratedQuestions(tag);
  // A model that could read no earlier result still asks about the record.
  const earlier = sent.includes(earlierResult(0))
    ? [aliasOf(sent, earlierResult(0))]
    : [];
  const rows = [
    [text.earlier, ['evidence-1', ...earlier]],
    [text.meal, [aliasOf(sent, visitRegenerationMeals[0]!)]],
    [text.photo, [aliasOf(sent, visitRegenerationPhoto.observation)]],
  ] as const;
  const reply = JSON.parse(questions().text!);
  const [template] = reply.value.questions;
  reply.value.questions = rows.map(([questionText, evidenceIds]) => ({
    ...template,
    questionText,
    evidenceIds,
  }));
  reply.citations = [...new Set(rows.flatMap(([, ids]) => ids))];
  return { text: JSON.stringify(reply) };
}

/** Reads the meals and photos, then every page of earlier results, and
 * answers. It decides from the messages, as a model does. */
function scriptedModel() {
  let tag = '';
  let reads = 0;
  let sentNow: string[] = [];
  const read = (sent: string) => {
    if (!reads)
      return {
        name: visitConversationToolId,
        args: { fromDate: '2026-10-01', toDate: '2026-10-07' },
      };
    const cursor = [...sent.matchAll(/"nextCursor":"([^"]+)"/gu)][reads - 2];
    if (reads > 1 && !cursor) return;
    const args = {
      query: earlierResultWord,
      ...(cursor && { cursor: cursor[1] }),
    };
    return { name: appDataReads.conversation, args };
  };
  return {
    start(next: string) {
      tag = next;
      reads = 0;
      sentNow = [];
    },
    /** Every earlier result that the model could read in this generation. */
    earlierRead: () =>
      new Set(sentNow.join('').match(/이전 정리 \d+번/gu) ?? []).size,
    reply(offersTools: boolean, wire: unknown): SyntheticVisitReply {
      const sent = plain(JSON.stringify(wire));
      sentNow.push(sent);
      if (sentNow.length > 20) throw new Error('unbounded model calls');
      // The 8K path first asks which read to run, as a closed choice.
      const format = (wire as { responseFormat?: ClosedChoice }).responseFormat;
      const next = read(sent);
      if (format?.name === 'staged_read_selection') {
        const allowed = format.schema.properties.choice.enum;
        const wanted = next && `read:${next.name}`;
        const choice =
          wanted && allowed.includes(wanted) ? wanted : 'ready_to_finalize';
        return { text: JSON.stringify({ choice }) };
      }
      if (!next || !offersTools) return answer(sent, tag);
      reads += 1;
      return { calls: [next] };
    },
  };
}
type ClosedChoice = {
  readonly name: string;
  readonly schema: {
    readonly properties: {
      readonly choice: { readonly enum: readonly string[] };
    };
  };
};

function selectedModel(
  kind: VisitModelKind,
  model: ReturnType<typeof scriptedModel>,
  beforeAnswer: () => Promise<unknown> | undefined,
) {
  const local = kind === 'on-device';
  const inner = syntheticVisitProvider(kind, model.reply);
  // The adapter stays the shared one. A test may act while a call runs, and a
  // closed native read answers as the real bridge does.
  const provider = new Proxy(inner, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      if (key === 'retireToolCallback') return async () => 'drained';
      if (key === 'generate')
        return async (...args: unknown[]) => {
          await beforeAnswer();
          return value.apply(target, args);
        };
      if (key === 'stream')
        return async function* (...args: unknown[]) {
          await beforeAnswer();
          yield* value.apply(target, args) as AsyncIterable<unknown>;
        };
      return value.bind(target);
    },
  });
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
