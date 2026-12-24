import { act, screen, waitFor } from '@testing-library/react-native';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { closeLocalAgentMemory } from '../../../memory/localAgentMemory';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import {
  syntheticVisitProvider,
  visitModelId,
  type SyntheticVisitReply,
  type VisitModelKind,
} from '../../../routes/overview/testSupport/syntheticVisitReplies';
import {
  health,
  questions,
} from '../../../routes/overview/testSupport/visitReplyScripts';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import * as secureDatabase from '../../../storage/secureDatabase';
import { captureConversationToolSources } from '../captureConversationToolSources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { openAiFeatureLocalData, type AiFeatureLocalData } from '../localData';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { createVisitQuestionFeatureServices } from '../visitQuestionFeatureServices';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import {
  pressWhenEnabled,
  showGeneratedVisitQuestion,
  type visitSaveSurfaces,
} from './visitQuestionSaveSurface';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
type Artifacts = ReturnType<typeof createConversationArtifactStorage>;

/** One cited period per topic, so that a question can cite up to three. */
async function putThreeTopics({ records }: Fixture) {
  await records.put('health_observation', {
    ...healthObservation('heart-rate', 'heart_rate', '2026-10-01T01:00:00Z'),
    value: { kind: 'quantity', amount: 71, unit: 'count/min' },
  });
  const { provenance, reviewState } = healthObservation('any', 'any', now);
  const at = '2026-10-02T01:00:00Z';
  await records.put('symptom_entry', {
    ...{ status: 'active', id: 'symptom', description: '합성 두통' },
    ...{ effectiveAt: at, recordedAt: at, ingestedAt: at, severity: 3 },
    ...{ provenance, reviewState },
  } as never);
}

/** Earlier AI answers, each in a saved conversation of its own. */
async function putEarlierAnswers(artifacts: Artifacts, count: number) {
  for (let index = 0; index < count; index += 1) {
    const sessionId = `earlier-${index}`;
    const generation = await artifacts.currentGeneration();
    await artifacts.createSession(sessionId, generation);
    await artifacts.append({
      ...{ id: `earlier-turn-${index}`, sessionId, status: 'complete' },
      createdAt: `2026-10-05T00:0${index}:00.000Z`,
      ...{ providerId: 'provider', modelId: 'model' },
      question: `합성 질문 ${index}`,
      answer: `합성 이전 정리 ${index}`,
      ...{ sources: [], citations: [] },
    });
  }
}

const questionTexts = [
  '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?',
  '심박수 기록은 다음 진료에서 어떻게 확인하면 좋을까요?',
  '두통 기록은 다음 진료에서 어떻게 이야기할까요?',
];

/** One reply with a question for each entry of `cites`. */
function questionsReply(cites: readonly (readonly number[])[]) {
  const reply = JSON.parse(questions().text);
  const [template] = reply.value.questions;
  const ids = cites.map(entry => entry.map(number => `evidence-${number}`));
  reply.value.questions = ids.map((evidenceIds, index) => ({
    ...template,
    questionText: questionTexts[index],
    evidenceIds,
  }));
  reply.citations = [...new Set(ids.flat())];
  return { text: JSON.stringify(reply) };
}

/** Generates questions on a real surface over SQLite, saves all of them
 * unedited in one press and reads them back as a new launch does. The model
 * reads three periods, then `earlier` AI answers `searches` times. Only its
 * replies and the native ports are synthetic. The caller mocks secureDatabase. */
export async function saveGeneratedVisitQuestions(input: {
  readonly surface: (typeof visitSaveSurfaces)[number];
  readonly model?: VisitModelKind;
  readonly earlier: number;
  readonly searches?: number;
  /** Evidence numbers that each question cites: 1 to 3 are the periods (sleep,
   * heart rate, symptoms), 4 and later are the earlier AI answers. */
  readonly cites: readonly (readonly number[])[];
  /** Before generation, when only the synthetic records are stored. */
  readonly beforeCreate?: (f: Fixture) => Promise<unknown>;
  /** After the question is shown and before the save button is pressed. */
  readonly beforeSave?: (f: Fixture) => Promise<unknown>;
}) {
  const { model = 'account' } = input;
  const f = await visitHealthFixture('sleep');
  const ports = jest.mocked(secureDatabase);
  ports.openLocalStorage.mockResolvedValue(f.records as never);
  ports.openLocalAgentMemoryDatabase.mockResolvedValue(f.database as never);
  // Local data opened for an earlier scene must not be used again.
  ports.isCurrentLocalRecordRepository.mockImplementation(
    owner => (owner as unknown) === f.records,
  );
  ports.isCurrentLocalAgentMemoryDatabase.mockImplementation(
    owner => (owner as unknown) === f.database,
  );
  const artifacts = createConversationArtifactStorage(f.database);
  await putThreeTopics(f);
  await putEarlierAnswers(artifacts, input.earlier);
  await input.beforeCreate?.(f);
  const savedBefore = (await f.records.list('visit_question')).length;

  const registry = new LocalEvidenceReferenceRegistry();
  // Jest cannot run the app's lazy imports, so each call that holds one gets
  // the same production module here.
  const loadLocalData = async (): Promise<AiFeatureLocalData> => {
    const data = await openAiFeatureLocalData();
    return {
      ...data,
      openConversationArtifactStorage: async () => artifacts,
      conversationArtifactDiscovery: async owner =>
        createConversationArtifactDiscovery({
          ...{
            database: f.database,
            storage: artifacts,
            registry: owner,
            data,
          },
        }),
    };
  };
  const loadSaved = async (appointmentId: string, owner = registry) => {
    const data = await loadLocalData();
    return loadSavedVisitQuestionState({
      ...{ appointmentId, records: f.records, registry: owner, data },
      sourceReader: data.repository,
      readHealthContext: data.readHealthContext,
    });
  };
  const save = jest
    .spyOn(defaultVisitQuestionRouteOperations, 'save')
    .mockImplementation(value =>
      saveVisitQuestionRoute(value, async () =>
        require('../../../agent/visitQuestions/localContext'),
      ),
    );
  const { generatedArtifactTools, registerVisitQuestionSource } =
    createVisitQuestionFeatureServices({
      ...{ loadLocalData, privateLocalData: loadLocalData, registry },
    });
  const services = {
    ...{ generatedArtifactTools, registerVisitQuestionSource },
    loadSavedVisitQuestions: loadSaved,
    resolveSource: registry.resolve.bind(registry),
  };
  const runTurn = createConversationVisitTurn({
    ...{ loadLocalData, registry, loadSaved, generatedArtifactTools },
    registerSource: registerVisitQuestionSource,
  });
  const search = {
    calls: [{ name: appDataReads.conversation, args: { query: '합성' } }],
  };
  const replies: SyntheticVisitReply[] = [
    { calls: [health({ topics: ['sleep', 'measurements', 'symptoms'] })] },
    ...Array.from({ length: input.searches ?? 1 }, () => search),
    questionsReply(input.cites),
  ];
  const receive = jest.fn(() =>
    replies.length > 1 ? replies.shift()! : replies[0]!,
  );
  const provider = syntheticVisitProvider(model, receive);
  const local = model === 'on-device';
  const selectedAi = {
    ...{ status: 'ready', provider, modelId: visitModelId },
    selection: { providerId: provider.id, modelId: visitModelId },
    ...{ recipient: 'Synthetic', remoteProcessing: !local },
    option: {
      ...{ provider, modelId: visitModelId, displayName: 'Synthetic' },
      privacyBoundary: local ? 'on-device' : 'selected-context-remote',
      availability: { status: 'available' },
      contextWindowTokens: local ? 8192 : 200_000,
      ...(local ? { nativeContextAdmission: true } : {}),
    },
  } as never;
  const access = {
    resolveSelectedAi: async () => selectedAi,
    confirmConsent: async () => true,
  };
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...{ bridgeAvailable: true, currentPhase: () => 'active' },
    protectedDataAvailable: async () => true,
    ...{ begin: async () => true, isActive: async () => true },
    ...{ end: () => {}, subscribe: () => () => {} },
  });
  let ids = 0;
  const store = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => artifacts,
      createId: () => `visit-save-${++ids}`,
      now: () => now,
      captureToolSources: async (event, sessionId) =>
        captureConversationToolSources(event, registry, artifacts, sessionId),
    }),
  });
  let shown: Awaited<ReturnType<typeof showGeneratedVisitQuestion>>;
  try {
    shown = await showGeneratedVisitQuestion(input.surface, {
      ...{ f, store, services, access, loadSaved, runTurn },
      // Questions saved before come first and are selected already.
      select: input.cites.map((_, index) => savedBefore + index),
    });
    const button = shown.saveButton;
    await waitFor(() => expect(screen.getByTestId(button)).toBeEnabled());
    await input.beforeSave?.(f);
    const modelCalls = receive.mock.calls.length;
    await pressWhenEnabled(button);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledTimes(modelCalls);
    return {
      rows: await f.records.list('visit_question'),
      restored: await loadSaved(
        f.prepared.appointment.id,
        new LocalEvidenceReferenceRegistry(),
      ),
    };
  } finally {
    await shown!?.unmount();
    store.dispose();
    save.mockRestore();
    await closeLocalAgentMemory();
    f.close();
  }
}
