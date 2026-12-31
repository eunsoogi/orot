import { scopeMutationAfterHealthRead } from './visitScopedMutationModel';
import { act, screen, waitFor } from '@testing-library/react-native';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { closeLocalAgentMemory } from '../../../memory/localAgentMemory';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import {
  syntheticVisitProvider,
  visitModelId,
  type SyntheticVisitReply,
  type VisitModelKind,
} from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import { health } from '../../../routes/overview/testSupport/visitReplyScripts';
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
  putEarlierAnswers,
  putThreeTopics,
  questionsReply,
  type Artifacts,
  type Fixture,
} from './visitQuestionSaveRecords';
import {
  pressWhenEnabled,
  showGeneratedVisitQuestion,
  type visitSaveSurfaces,
} from './visitQuestionSaveSurface';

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
  readonly beforeCreate?: (
    f: Fixture,
    artifacts: Artifacts,
  ) => Promise<unknown>;
  /** While the model answers with the records it read. */
  readonly duringModel?: (f: Fixture) => Promise<unknown>;
  /** Reads after the searches. One that follows a disclosed source needs what
   * the model was sent. */
  readonly reads?: readonly (
    SyntheticVisitReply | ((sent: string) => SyntheticVisitReply)
  )[];
  /** The generated texts, when the usual ones do not fit. */
  readonly texts?: readonly string[];
  /** The reason of every question, when the usual one does not fit. */
  readonly rationale?: string;
  /** How the model asks for the periods. */
  readonly detail?: 'summary' | 'weekly';
  /** After the question is shown and before the save button is pressed. */
  readonly beforeSave?: (f: Fixture) => Promise<unknown>;
  /** After the first press has settled, while the surface is still shown. */
  readonly afterSave?: (shown: {
    readonly f: Fixture;
    readonly save: jest.SpyInstance;
    /** Presses the save button again and waits until the card settled. */
    readonly press: () => Promise<void>;
    /** Unmounts a card and draws it again over the same conversation. */
    readonly redraw: () => Promise<void>;
    readonly emit: ReturnType<typeof installExecutionPhases>;
  }) => Promise<unknown>;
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
  await input.beforeCreate?.(f, artifacts);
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
  const replies: NonNullable<typeof input.reads>[number][] = [
    {
      calls: [
        health({
          topics: ['sleep', 'measurements', 'symptoms'],
          detail: input.detail ?? 'summary',
        }),
      ],
    },
    ...Array.from({ length: input.searches ?? 1 }, () => search),
    ...(input.reads ?? []),
    questionsReply(input.cites, input.texts, input.rationale),
  ];
  const receive = jest.fn((_offersTools: boolean, wire: unknown) => {
    const next = replies.length > 1 ? replies.shift()! : replies[0]!;
    return typeof next === 'function' ? next(JSON.stringify(wire)) : next;
  });
  const answering = syntheticVisitProvider(model, receive);
  const { duringModel } = input;
  const provider = duringModel
    ? scopeMutationAfterHealthRead(answering, () => duringModel(f))
    : answering;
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
  const emit = installExecutionPhases();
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
    const press = async () => {
      await pressWhenEnabled(button);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(3000);
      });
    };
    await press();
    if (input.afterSave) {
      const { redraw } = shown;
      await input.afterSave({ f, save, press, redraw, emit });
    } else expect(save).toHaveBeenCalledTimes(1);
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
