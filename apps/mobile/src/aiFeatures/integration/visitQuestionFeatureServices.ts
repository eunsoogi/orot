import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureServices } from './featureServices';
import { createPassiveVisitGeneratedDiscovery } from '../../agent/visitQuestions/overviewVisitPrefetch';
import { loadSavedVisitQuestionState } from './savedVisitQuestions';
import { createVisitQuestionSourceService } from './visitQuestionSourceRegistration';
import { createConversationVisitTurn } from './conversationVisitTurn';
import { savedVisitQuestionLoadFailure } from './savedVisitQuestionFailure';

/** Assemble visit adapters and convert database setup failures to safe read codes. */
export function createVisitQuestionFeatureServices(input: {
  loadLocalData: () => Promise<AiFeatureLocalData>;
  privateLocalData: () => Promise<AiFeatureLocalData>;
  registry: LocalEvidenceReferenceRegistry;
}) {
  const generatedArtifactTools: NonNullable<
    AiFeatureServices['generatedArtifactTools']
  > = async () => {
    const data = await input.privateLocalData();
    return {
      tools: createPassiveVisitGeneratedDiscovery(data, input.registry),
      validate: (references, signal) =>
        input.registry.revalidateEvidence(references, signal),
      owns: reference => Boolean(input.registry.resolve(reference)),
    };
  };
  const loadSavedVisitQuestions: AiFeatureServices['loadSavedVisitQuestions'] =
    async appointmentId => {
      try {
        const data = await input.loadLocalData();
        const { openLocalStorage, isCurrentLocalRecordRepository } =
          await import('../../storage/secureDatabase');
        const records = await openLocalStorage();
        const presentationOwnerCurrent = () =>
          isCurrentLocalRecordRepository(records) &&
          data.isCurrentDatabase?.() !== false;
        const result = await loadSavedVisitQuestionState({
          appointmentId,
          records,
          sourceReader: data.repository,
          registry: input.registry,
          readHealthContext: data.readHealthContext,
          data,
        });
        if (!presentationOwnerCurrent())
          return savedVisitQuestionLoadFailure(
            appointmentId,
            'storage_read_failed',
          );
        return result.status === 'ready'
          ? { ...result, presentationOwnerCurrent }
          : result;
      } catch {
        return savedVisitQuestionLoadFailure(
          appointmentId,
          'storage_read_failed',
        );
      }
    };
  const source = createVisitQuestionSourceService(
    input.registry,
    input.loadLocalData,
  );
  return {
    generatedArtifactTools,
    loadSavedVisitQuestions,
    ...source,
    prepareVisitQuestionTurn: createConversationVisitTurn({
      loadLocalData: input.privateLocalData,
      registry: input.registry,
      loadSaved: loadSavedVisitQuestions,
      generatedArtifactTools,
      registerSource: source.registerVisitQuestionSource,
    }),
  };
}
