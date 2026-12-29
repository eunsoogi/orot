import type { LanguageModelProvider } from '@orot/model-runtime';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import type { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { runRagConversationTurn } from '../service';
import type {
  materialArchiveData,
  materialArchiveGeneration,
} from './expectMaterialArchive';

/** The production conversation service with a synthetic model. A test may
 * change the model between requests. */
export function materialConversationService({
  fake,
  data,
  generate,
  model = { recipient: fake.selected.recipient, toolCalling: true },
  ragRunner = runRagConversationTurn,
  providerInstance,
}: {
  fake: ReturnType<typeof publicEvidenceFixture>;
  data: ReturnType<typeof materialArchiveData>['data'];
  generate: ReturnType<typeof materialArchiveGeneration>;
  model?: { recipient: string; toolCalling: boolean };
  ragRunner?: typeof runRagConversationTurn;
  /** Preserve an actual native adapter's identity instead of making a plain copy. */
  providerInstance?: LanguageModelProvider;
}) {
  return createRagConversationService({
    consent: {
      ...fake.consent,
      isAuthorizationCurrent: () => true,
      subscribeAuthorizationInvalidation: () => () => {},
    },
    queryConsent: { authorize: async () => 'authorized' },
    externalEvidence: { search: jest.fn() },
    loadLocalData: async () => data,
    selectedAi: async () => ({
      ...fake.selected,
      recipient: model.recipient,
      provider: providerInstance ?? {
        ...fake.selected.provider,
        generate,
        capabilities: {
          ...fake.selected.provider.capabilities,
          toolCalling: model.toolCalling,
          streaming: false,
          structuredOutput: false,
        },
      },
    }),
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner,
  });
}
