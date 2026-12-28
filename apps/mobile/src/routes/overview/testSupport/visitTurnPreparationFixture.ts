import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { createConversationVisitTurn } from '../../../aiFeatures/integration/conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import type { ConversationScreenProps } from '../../../ragConversation/ConversationScreenProps';

/** The Visit turn over real protected rows, with an on-device selection that
 * needs no transfer consent. The caller owns the database and its lifetime. */
export function visitTurnPreparation(
  f: Awaited<ReturnType<typeof visitHealthFixture>>,
  db: Parameters<typeof createLocalHealthEvidenceRepository>[0],
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const repository = createLocalHealthEvidenceRepository(db);
  const option = createAppleSelectionOption('available', 4096);
  const data = { ...localData([]).data, repository };
  const loadSaved = (appointmentId: string) =>
    loadSavedVisitQuestionState({
      appointmentId,
      records: f.records,
      sourceReader: repository,
      readHealthContext: f.read,
      registry,
    });
  const register = jest.fn();
  const run = createConversationVisitTurn({
    loadLocalData: async () => data,
    registry,
    loadSaved,
    registerSource: register,
  });
  const prepare: NonNullable<
    ConversationScreenProps['prepareVisitQuestions']
  > = (question, _history, signal, observer, context) =>
    run({
      question,
      signal: signal!,
      observer,
      context,
      resolveSelectedAi: async () => ({
        status: 'ready',
        provider: option.provider,
        option,
        modelId: option.modelId,
        selection: {
          providerId: option.provider.id,
          modelId: option.modelId,
        },
        recipient: 'synthetic on-device',
        remoteProcessing: false,
      }),
      confirmConsent: async () => false,
    });
  const services = {
    resolveSource: registry.resolve.bind(registry),
    registerVisitQuestionSource: register,
  };
  return { registry, loadSaved, prepare, services };
}
