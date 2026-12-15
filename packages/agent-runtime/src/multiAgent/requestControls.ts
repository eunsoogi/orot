import type { LanguageModelProvider } from '@orot/model-runtime';
import type { MultiAgentBudget } from './contracts';

// Some account-backed endpoints reject sampling controls entirely rather than ignoring them.
export function requestControls(
  provider: LanguageModelProvider,
  budget: MultiAgentBudget,
  temperature: number,
) {
  const supported = provider.capabilities.requestControls ?? [];
  return {
    ...(supported.includes('maxOutputTokens') &&
    (budget.executionLimits !== 'unbounded' || budget.contextProfile === 'analysis_8k')
      ? { maxOutputTokens: budget.maxOutputTokens }
      : {}),
    ...(supported.includes('temperature') ? { temperature } : {}),
  };
}
