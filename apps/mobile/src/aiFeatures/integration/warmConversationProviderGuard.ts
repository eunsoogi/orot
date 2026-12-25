import {
  providerFailure,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';

export const selectionChanged = () =>
  providerFailure({
    code: 'invalid_provider',
    message: 'The conversation model selection changed.',
    retryable: false,
  });

/** An account/model epoch can retire after the late catalog check or while
 * required consent is pending. Return a selection failure before entering
 * transport so the caller does not mistake an expired owner for an outage.
 */
export function warmConversationProviderGuard(
  provider: LanguageModelProvider,
  current?: () => boolean,
  durable?: () => Promise<boolean>,
): LanguageModelProvider {
  if (!current) return provider;
  const permitted = async () =>
    current() && (!durable || (await durable())) && current();
  return {
    ...provider,
    async generate(request, options) {
      return (await permitted()) && current()
        ? provider.generate(request, options)
        : selectionChanged();
    },
    ...(provider.stream
      ? ({
          async *stream(request, options) {
            if (!(await permitted()) || !current()) {
              yield selectionChanged();
              return;
            }
            if (!apiKeyProviderDescriptor(provider.id)) {
              yield* provider.stream!(request, options);
              return;
            }
            // A pending read can outlive its selection. Check the in-memory
            // owner per event and repeat the durable check only at completion.
            for await (const result of provider.stream!(request, options)) {
              const completed = result.ok && result.value.type === 'completed';
              if ((completed && !(await permitted())) || !current()) {
                yield selectionChanged();
                return;
              }
              yield result;
              if (!result.ok || completed) return;
            }
          },
        } satisfies Pick<LanguageModelProvider, 'stream'>)
      : {}),
    ...(provider.searchPublicWeb
      ? ({
          async searchPublicWeb(request, options) {
            return (await permitted()) && current()
              ? provider.searchPublicWeb!(request, options)
              : selectionChanged();
          },
        } satisfies Pick<LanguageModelProvider, 'searchPublicWeb'>)
      : {}),
  };
}
