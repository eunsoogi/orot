import {
  normalizePublicWebPage,
  providerFailure,
  providerSuccess,
  type ProviderResult,
  type PublicWebSearchResponse,
} from '@orot/model-runtime';
import type { ChatGPTPlanProviderOptions } from './provider';
import type { ChatGPTPlanWebSearchResult } from './native-contract';
import { toProviderError } from './errors';

const malformed = () =>
  providerFailure<PublicWebSearchResponse>({
    code: 'internal_error',
    message: 'ChatGPT returned invalid public web-search evidence.',
    retryable: false,
  });

// Public query text may include Unicode, but C0, DEL and C1 controls stay out of dispatch.
function hasQueryControlCharacters(query: string): boolean {
  return [...query].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
  });
}

/** One isolated selected-account request. Never enters the private function continuation cache.
 * Local cancellation is a request to stop, not an acknowledgement that remote work stopped. */
export function searchPublicWeb(
  options: ChatGPTPlanProviderOptions,
  requestID: string,
  query: string,
  signal?: AbortSignal,
): Promise<ProviderResult<PublicWebSearchResponse>> {
  const start = options.bridge.startPublicWebSearch;
  if (
    !start ||
    typeof query !== 'string' ||
    !query ||
    query !== query.trim() ||
    [...query].length > 240 ||
    hasQueryControlCharacters(query)
  ) {
    return Promise.resolve(
      providerFailure({
        code: 'invalid_request',
        message: 'The public search query is invalid.',
        retryable: false,
      }),
    );
  }
  return new Promise((resolve) => {
    let settled = false,
      cancelRequested = false,
      started = false;
    let unsubscribe = () => {};
    const cancelNative = () => {
      try {
        options.bridge.cancelResponse(requestID);
      } catch {
        /* Cancellation has no remote acknowledgement. */
      }
    };
    const finish = (result: ProviderResult<PublicWebSearchResponse>, cancel = false) => {
      if (settled) return;
      settled = true;
      cancelRequested = cancel;
      unsubscribe();
      signal?.removeEventListener('abort', abort);
      if (cancel && started) cancelNative();
      resolve(result);
    };
    const abort = () =>
      finish(
        providerFailure({
          code: 'provider_unavailable',
          message: 'The public search was cancelled.',
          retryable: false,
        }),
        true,
      );
    if (signal?.aborted) {
      abort();
      return;
    }
    try {
      unsubscribe = options.bridge.subscribe((event) => {
        if (settled || event.requestId !== requestID) return;
        if (event.type === 'response_started') {
          // Native emits this lifecycle packet before public evidence too. Validate
          // its bounded identity, but never cache it as a private continuation.
          if (
            typeof event.responseId !== 'string' ||
            !event.responseId.trim() ||
            event.responseId.length > 200
          )
            finish(malformed(), true);
          return;
        }
        if (event.type === 'text_delta') {
          if (typeof event.text !== 'string') {
            finish(malformed(), true);
            return;
          }
          // The public tool consumes only the final annotated evidence body.
        } else if (event.type === 'failed') finish(providerFailure(toProviderError(event.error)));
        else if (event.type === 'completed') {
          const webSearch = normalizeResult(event.webSearch);
          if (
            typeof event.text !== 'string' ||
            !event.text.trim() ||
            event.toolCalls?.length ||
            !webSearch
          ) {
            finish(malformed(), true);
          } else finish(providerSuccess({ text: event.text, ...webSearch }));
        } else finish(malformed(), true);
      });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) {
        abort();
        return;
      }
      started = true;
      Promise.resolve(
        start.call(options.bridge, requestID, options.issuedClientID, {
          model: options.model.slug,
          publicWebQuery: query,
        }),
      ).then(
        () => {
          // A bridge may defer registration until after cancellation. Repeat the stop
          // request once it acknowledges start so an orphan cannot silently continue.
          if (cancelRequested) cancelNative();
        },
        (error) => finish(providerFailure(toProviderError(error)), true),
      );
    } catch (error) {
      finish(providerFailure(toProviderError(error)), true);
    }
  });
}

/** Native bridge packets remain untrusted. The shared page policy preserves each
 * safe URL without promoting malformed metadata or rejecting the other pages. */
function normalizeResult(input: unknown): ChatGPTPlanWebSearchResult | undefined {
  if (!input || typeof input !== 'object') return;
  const value = input as ChatGPTPlanWebSearchResult;
  if (
    !Number.isSafeInteger(value.callCount) ||
    value.callCount < 1 ||
    !Array.isArray(value.citations)
  )
    return;
  const citations = value.citations.flatMap((citation) => {
    const page = normalizePublicWebPage(citation);
    return page ? [page] : [];
  });
  return citations.length ? { callCount: value.callCount, citations } : undefined;
}
