export type UsageProvider =
  'chatgpt' | 'openai-api' | 'anthropic-api' | 'gemini-api';

type Dashboard = { readonly url: string } & (
  | {
      readonly kind: 'usage' | 'credits' | 'spendLimits';
      readonly brand?: never;
    }
  | { readonly kind: 'billing' | 'promotionalCredits'; readonly brand: string }
);

/** Official destinations only, never parameterized with account or device data.
 * Promotional credits, billing, configured limits and request usage are separate dashboards. */
export const providerUsageDashboards: Record<
  UsageProvider,
  readonly Dashboard[]
> = {
  chatgpt: [{ kind: 'usage', url: 'https://chatgpt.com/settings/usage' }],
  'openai-api': [
    { kind: 'usage', url: 'https://platform.openai.com/usage' },
    {
      kind: 'credits',
      url: 'https://platform.openai.com/settings/organization/billing/credit-grants',
    },
    {
      kind: 'spendLimits',
      url: 'https://platform.openai.com/settings/organization/limits',
    },
  ],
  'anthropic-api': [
    { kind: 'usage', url: 'https://platform.claude.com/spending/api-usage' },
    { kind: 'credits', url: 'https://platform.claude.com/spending/billing' },
    {
      kind: 'spendLimits',
      url: 'https://platform.claude.com/spending/spend-limits',
    },
  ],
  'gemini-api': [
    { kind: 'usage', url: 'https://aistudio.google.com/usage' },
    {
      kind: 'billing',
      brand: 'Google AI Studio',
      url: 'https://aistudio.google.com/billing',
    },
    {
      kind: 'promotionalCredits',
      brand: 'Google Cloud',
      url: 'https://console.cloud.google.com/billing/credits',
    },
    { kind: 'spendLimits', url: 'https://aistudio.google.com/spend' },
  ],
};

export const isWindowedUsageProvider = (provider: UsageProvider) =>
  provider === 'chatgpt';
