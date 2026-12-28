import { nativeContextTokenCounter, type NativeContextTokenCounter } from './contextTokens';
import type { LanguageModelProvider } from './contracts';

/** Resolved staged-analysis capabilities for a selected model adapter.
 * Depends only on declared adapter capabilities and context window, never on
 * provider identity or where the model runs. */
export interface StagedAnalysisCapabilities {
  readonly structuredOutput: boolean;
  readonly toolCalling: boolean;
  readonly tokenCounter: NativeContextTokenCounter | undefined;
  readonly retireToolCallback: boolean;
  readonly declaredWindowTokens: number | undefined;
}

function isValidOptionalWindow(value: number | undefined): boolean {
  return value === undefined || (Number.isSafeInteger(value) && value > 0);
}

/** Resolve structured output, tool calling, token counter, callback retirement,
 * and effective declared context window in one place. Never widens an explicit
 * smaller cap from either the adapter or the selected model option. */
export function resolveStagedAnalysisCapabilities(
  provider: LanguageModelProvider | undefined,
  selectedWindowTokens?: number,
): StagedAnalysisCapabilities {
  const capabilities = provider?.capabilities;
  const providerWindow = capabilities?.contextWindowTokens;
  const declaredWindowTokens =
    !isValidOptionalWindow(providerWindow) || !isValidOptionalWindow(selectedWindowTokens)
      ? undefined
      : providerWindow !== undefined && selectedWindowTokens !== undefined
        ? Math.min(providerWindow, selectedWindowTokens)
        : (providerWindow ?? selectedWindowTokens);
  return {
    structuredOutput: capabilities?.structuredOutput === true,
    toolCalling: capabilities?.toolCalling === true,
    tokenCounter: provider ? nativeContextTokenCounter(provider) : undefined,
    retireToolCallback: typeof provider?.retireToolCallback === 'function',
    declaredWindowTokens,
  };
}

/** Whether the selected adapter declares every capability required for measured
 * staged analysis with exact callback retirement. */
export function supportsStagedAnalysisCapabilities(
  provider: LanguageModelProvider,
  selectedWindowTokens?: number,
): boolean {
  const capabilities = resolveStagedAnalysisCapabilities(provider, selectedWindowTokens);
  return (
    capabilities.structuredOutput &&
    capabilities.toolCalling &&
    capabilities.tokenCounter !== undefined &&
    capabilities.retireToolCallback &&
    (selectedWindowTokens === undefined || capabilities.declaredWindowTokens !== undefined)
  );
}
