import type { LanguageModelProvider } from '@orot/model-runtime';
import { bindImageInputPort } from '@orot/model-runtime';
import { createAppleSelectionOption } from '../../providers/selection/options';

/** One isolated synthetic catalogue and selected-AI store for the existing diet-model route tests. */
export function createSettingsDietModelFixture() {
  const base = createAppleSelectionOption('available');
  function exactOption(id: string, model: string, title: string) {
    const provider: LanguageModelProvider = {
      id,
      kind: 'language-model',
      displayName: title,
      capabilities: base.provider.capabilities,
      generate: jest.fn(),
    };
    const send = jest.fn();
    bindImageInputPort(provider, {
      model,
      destination: 'on-device',
      support: async () => 'supported',
      send,
    });
    return {
      ...base,
      provider,
      modelId: model,
      displayName: title,
    };
  }

  const legacy = base;
  const next = exactOption('apple-synthetic-new', 'new-id', '새 식단 모델');
  const selectionOf = (option: typeof legacy) => ({
    providerId: option.provider.id,
    modelId: option.modelId,
  });
  const store = { load: async () => null, save: jest.fn(), clear: jest.fn() };
  const serviceDependencies = {
    selectedAi: {
      selectionStore: store,
      chatGPTServices: {
        listAccounts: async () => [],
        listModels: jest.fn(),
        signIn: jest.fn(),
        signOut: jest.fn(),
        cancelSignIn: jest.fn(),
      },
      loadAppleOption: async () => legacy,
    },
  };
  return { legacy, next, selectionOf, store, serviceDependencies };
}
