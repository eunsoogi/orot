import type { PublicWebSearch } from '@orot/model-runtime';

/** No timer ends a search. Stop or a withdrawn permission ends the wait at once,
 * also when the provider does not answer its signal, and nothing is retried. */
export async function stoppablePublicWebRequest(
  search: PublicWebSearch,
  query: string,
  signal: AbortSignal,
) {
  let stop = () => {};
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(new Error('Public web search stopped.'));
  });
  if (signal.aborted) stop();
  // Listen before the provider does, so that Stop wins over its own rejection.
  else signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) return await stopped;
    return await Promise.race([search({ query }, { signal }), stopped]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
