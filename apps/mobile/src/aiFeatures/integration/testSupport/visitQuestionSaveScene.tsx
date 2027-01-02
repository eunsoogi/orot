import type { VisitSaveSceneInput } from './visitQuestionSaveSceneInput';
import { scopeMutationAfterHealthRead } from './visitScopedMutationModel';
import { act, screen, waitFor } from '@testing-library/react-native';
import {
  visitHealthFixture,
  periodWindow,
} from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { closeLocalAgentMemory } from '../../../memory/localAgentMemory';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import {
  syntheticVisitProvider,
  visitModelId,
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
} from './visitQuestionSaveRecords';
import {
  pressWhenEnabled,
  showGeneratedVisitQuestion,
} from './visitQuestionSaveSurface';

/** Generates questions on a real surface over SQLite, saves all of them
 * unedited in one press and reads them back as a new launch does. The model
 * reads three periods, then `earlier` AI answers `searches` times. Only its
 * replies and the native ports are synthetic. The caller mocks secureDatabase. */
export async function saveGeneratedVisitQuestions(input: VisitSaveSceneInput) {
  const { model = 'account' } = input;
  const f = await visitHealthFixture(
    'sleep',
    ':memory:',
    !!input.scopedMutation,
  );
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
  const runVisit = createConversationVisitTurn({
    ...{ loadLocalData, registry, loadSaved, generatedArtifactTools },
    registerSource: registerVisitQuestionSource,
  });
  let generation: Awaited<ReturnType<typeof runVisit>> | undefined;
  const runTurn: typeof runVisit = async value =>
    (generation = await runVisit(value));
  const search = {
    calls: [{ name: appDataReads.conversation, args: { query: '합성' } }],
  };
  const replies: NonNullable<typeof input.reads>[number][] = [
    {
      calls: [
        health({
          ...(input.scopedMutation ? { window: periodWindow } : {}),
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
  const base = syntheticVisitProvider(model, receive);
  let mutationAtCalls: number | undefined;
  let postMutationDispatches = 0;
  const provider = input.scopedMutation
    ? scopeMutationAfterHealthRead(
        base,
        async () => {
          mutationAtCalls = receive.mock.calls.length;
          await input.scopedMutation!(f);
        },
        () => postMutationDispatches++,
      )
    : base;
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
      ...(input.expectGenerationFailure
        ? { failed: () => generation?.status === 'failure' }
        : {}),
    });
    if (input.expectGenerationFailure) {
      expect(save).not.toHaveBeenCalled();
      expect(mutationAtCalls).toBeDefined();
      expect(receive).toHaveBeenCalledTimes(mutationAtCalls!);
      expect(postMutationDispatches).toBe(0);
      expect(
        (await artifacts.listCompletionIdentities()).filter(identity =>
          identity.sessionId.startsWith('visit-save-'),
        ),
      ).toEqual([]);
      return {
        rows: await f.records.list('visit_question'),
        restored: await loadSaved(
          f.prepared.appointment.id,
          new LocalEvidenceReferenceRegistry(),
        ),
        generation,
        errors: store.getSnapshot().sessions.map(session => session.error),
      };
    }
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
      generation,
      errors: store.getSnapshot().sessions.map(session => session.error),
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
