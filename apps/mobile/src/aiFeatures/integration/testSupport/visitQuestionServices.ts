import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  visitModelId,
  type syntheticVisitProvider,
} from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import * as secureDatabase from '../../../storage/secureDatabase';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { openAiFeatureLocalData, type AiFeatureLocalData } from '../localData';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { createVisitQuestionFeatureServices } from '../visitQuestionFeatureServices';

/** The app's own services for visit questions over the SQLite of the fixture.
 * The caller mocks secureDatabase. */
export function visitQuestionServices(
  f: Awaited<ReturnType<typeof visitHealthFixture>>,
) {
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
  return { artifacts, registry, loadSaved, services, runTurn };
}

/** The selected synthetic model as the app resolves it. */
export function selectedVisitModel(
  provider: ReturnType<typeof syntheticVisitProvider>,
  local: boolean,
) {
  return {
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
}
