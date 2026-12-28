import { ProviderUsageSection } from '../providers/ProviderUsageSection';
import { ApiKeyAccountCard } from '../providers/apiKey/ApiKeyAccountCard';
import { useApiKeyAccountState } from '../providers/apiKey/useApiKeyAccount';
import { openAIApiKeyAccountAdapter } from './openAIApiKeyAccount';
import { openAIApiKeyCardProvider } from './openAIApiKeyCardProvider';

/** The OpenAI API key, managed apart from ChatGPT subscription accounts, in the
 * same shared card as every other API-key provider. */
export function OpenAIApiKeyAccountCard({
  hideHeading,
}: { readonly hideHeading?: boolean } = {}) {
  const account = useApiKeyAccountState(openAIApiKeyAccountAdapter);
  return (
    <ApiKeyAccountCard
      provider={openAIApiKeyCardProvider}
      account={account}
      hideHeading={hideHeading}
      connectedDetails={
        hideHeading ? <ProviderUsageSection provider="openai-api" /> : undefined
      }
    />
  );
}
