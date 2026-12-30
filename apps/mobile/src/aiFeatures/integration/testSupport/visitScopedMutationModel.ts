import type { LanguageModelProvider } from '@orot/model-runtime';
/** Changes the records once, while the model answers a request that carries
 * the health records it asked for. */
export function scopeMutationAfterHealthRead(
  provider: LanguageModelProvider,
  mutate: () => Promise<unknown>,
): LanguageModelProvider {
  let performed = false;
  return {
    ...provider,
    async generate(request) {
      const result = await provider.generate(request);
      if (
        !performed &&
        request.messages.some(
          message =>
            message.role !== 'system' &&
            JSON.stringify(message).includes('evidence-2') &&
            JSON.stringify(message).includes('71'),
        )
      ) {
        performed = true;
        await mutate();
      }
      return result;
    },
  };
}
