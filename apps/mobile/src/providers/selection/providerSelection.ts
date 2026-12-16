import type { LanguageModelProvider } from '@orot/model-runtime';
import type {
  ProviderSelection,
  ProviderSelectionOption,
  ProviderSelectionRequirements,
  ProviderSelectionResolution,
} from './types';

export function supportsProviderRequirements(
  provider: LanguageModelProvider,
  requirements: ProviderSelectionRequirements,
): boolean {
  const { capabilities } = provider;
  if (
    !requirements.inputTypes.every(type =>
      capabilities.inputTypes.includes(type),
    )
  ) {
    return false;
  }
  if (requirements.streaming && !capabilities.streaming) return false;
  if (requirements.structuredOutput && !capabilities.structuredOutput) {
    return false;
  }
  if (requirements.toolCalling && !capabilities.toolCalling) return false;
  return true;
}

export function isProviderSelectionOptionSelectable(
  option: ProviderSelectionOption,
  requirements: ProviderSelectionRequirements,
): boolean {
  return (
    option.availability.status === 'available' &&
    supportsProviderRequirements(option.provider, requirements)
  );
}

export function filterSelectableProviders(
  options: readonly ProviderSelectionOption[],
  requirements: ProviderSelectionRequirements,
): readonly ProviderSelectionOption[] {
  return options.filter(option =>
    isProviderSelectionOptionSelectable(option, requirements),
  );
}

export function findSelectedOption(
  options: readonly ProviderSelectionOption[],
  selection: ProviderSelection | null,
) {
  return selection
    ? options.find(
        option =>
          option.provider.id === selection.providerId &&
          option.modelId === selection.modelId,
      )
    : undefined;
}

export function resolveProviderSelection(
  selection: ProviderSelection | null,
  options: readonly ProviderSelectionOption[],
  requirements: ProviderSelectionRequirements,
): ProviderSelectionResolution {
  if (!selection) return { ok: false, reason: 'selection-required' };

  // Both identifiers must still match; availability changes never choose another provider.
  const selected = findSelectedOption(options, selection);
  if (!selected) return { ok: false, reason: 'selection-unavailable' };
  if (selected.availability.status === 'unavailable') {
    return {
      ok: false,
      reason: 'provider-unavailable',
      message: selected.availability.message,
    };
  }
  if (!supportsProviderRequirements(selected.provider, requirements)) {
    return { ok: false, reason: 'missing-capability' };
  }

  return { ok: true, provider: selected.provider };
}

/** A resolved text selection may already be wrapped by an execution observer.
 * Recheck its current option without resolving an account or choosing a fallback. */
export function selectedTextModelError(
  selected: {
    readonly selection: ProviderSelection;
    readonly provider: LanguageModelProvider;
    readonly option: ProviderSelectionOption;
    readonly modelId: string;
    readonly remoteProcessing: boolean;
  },
  { requireMatchingOption = true } = {},
): 'provider_unavailable' | 'unsupported_capability' | undefined {
  const { option, provider, modelId, remoteProcessing, selection } = selected;
  if (
    selection.providerId !== provider.id ||
    selection.modelId !== modelId ||
    option.availability.status !== 'available' ||
    (requireMatchingOption &&
      (option.provider !== provider || option.modelId !== modelId)) ||
    remoteProcessing !== (option.privacyBoundary === 'selected-context-remote')
  )
    return 'provider_unavailable';
  if (!supportsProviderRequirements(provider, { inputTypes: ['text'] }))
    return 'unsupported_capability';
}
