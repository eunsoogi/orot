import type { LanguageModelProvider } from '@orot/model-runtime';
/** Synthetic host transport boundary only. Wait for an actual model request
 * carrying tool evidence before committing the real stock mutation. */
export function scopeMutationAfterHealthRead(
  provider: LanguageModelProvider,
  mutate: () => Promise<unknown>,
  onPostMutationDispatch: () => void,
): LanguageModelProvider {
  let performed = false;
  return {
    ...provider,
    async generate(request) {
      if (performed) onPostMutationDispatch();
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
