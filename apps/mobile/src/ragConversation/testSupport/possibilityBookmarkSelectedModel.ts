import { providerSuccess } from '@orot/model-runtime';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  requireSelectedAi,
  resolveSelectedAiProvider,
} from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { captureNativeConversationSelectionWitness } from '../../providers/selection/conversationNativeSelectionWitness';
import { activeSessionExecution } from './continuousSessionFixture';
import type { ProviderSelectionOption } from '../../providers/selection/types';

/** Use the real stock selection owner; replace only the local Keychain read and
 * Apple model implementation with fixture ports. A selection save retires old proof. */
export function possibilityBookmarkSelectedModel(
  option: ProviderSelectionOption,
  mode: string,
) {
  const selection = { providerId: option.provider.id, modelId: option.modelId };
  const store =
    mode === 'semantic-no-selection-proof'
      ? { selectionStore: providerSelectionStore }
      : undefined;
  let read: jest.SpyInstance | undefined;
  return {
    /** The shipping session proves the same live choice for this send. */
    sessionProof: {
      captureTemplateSelection() {
        const proof = captureNativeConversationSelectionWitness(store)?.(
          selection.providerId,
          'template',
        );
        return proof
          ? {
              current: proof,
              sameChoice: proof,
              recheckOwner: async () => proof(),
            }
          : undefined;
      },
      execution: activeSessionExecution(),
    },
    async resolve() {
      read ??= jest
        .spyOn(providerSelectionStore, 'load')
        .mockResolvedValue(selection);
      return requireSelectedAi(
        await resolveSelectedAiProvider({
          loadAppleOption: async () => option,
          ...store,
        }),
      );
    },
    /** What happens while the model answers. */
    async whileAnswering() {
      if (mode === 'semantic-stale-selection')
        await providerSelectionStore.save({
          ...selection,
          modelId: 'different-synthetic-option',
        });
    },
    close: () => read?.mockRestore(),
  };
}

/** Mark only the protected reader's return, never the stored history envelope. */
export function markPossibilityProofOutput(
  storage: ReturnType<typeof createConversationArtifactStorage>,
) {
  const marker = 'synthetic-proof-only-original';
  return {
    probe: {
      ...storage,
      async readPossibilityOriginal(
        input: Parameters<typeof storage.readPossibilityOriginal>[0],
      ) {
        const original = await storage.readPossibilityOriginal(input);
        return original
          ? { ...original, trailing: original.trailing + marker }
          : null;
      },
    },
    expectNoMarker(value: unknown) {
      expect(JSON.stringify(value)).not.toMatch(
        new RegExp(marker + '|synthetic-possibility-turn-1'),
      );
    },
  };
}

export function syntheticNoPossibilityOriginal(answer: string) {
  return providerSuccess({
    text: JSON.stringify({
      type: 'result',
      value: { answerKind: 'conversation', answer },
      citations: [],
    }),
    toolCalls: [],
    finishReason: 'complete' as const,
  });
}
