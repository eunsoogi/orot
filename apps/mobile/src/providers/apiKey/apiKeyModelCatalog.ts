import type {
  ApiConnectionErrorKind,
  ApiHttpTransport,
  ApiKeyProviderDescriptor,
  ApiModelSummary,
} from './apiKeyProviderTypes';
import {
  connectionErrorKind,
  fetchApiHttpTransport,
  fetchApiModelCatalogTransport,
} from './apiKeyHttp';

/** Bounded pagination: a hostile or broken catalog cannot keep the app requesting. */
const maxCatalogPages = 5;

export type ApiModelCatalogResult =
  | { readonly ok: true; readonly models: readonly ApiModelSummary[] }
  | { readonly ok: false; readonly kind: ApiConnectionErrorKind | 'cancelled' };

/** Lists the vendor's models with the given key. The same call doubles as the
 * connection check, so a wrong key, missing permission, exhausted quota or offline
 * device surfaces as a shared state before any health data is ever sent. */
export async function loadApiKeyModelCatalog(
  descriptor: ApiKeyProviderDescriptor,
  apiKey: string,
  options: {
    transport?: ApiHttpTransport;
    signal?: AbortSignal;
    observeModelPage?: (json: unknown) => void;
    requireComplete?: boolean;
    isCurrent?: () => boolean;
  } = {},
): Promise<ApiModelCatalogResult> {
  const transport =
    options.transport ??
    (options.requireComplete
      ? fetchApiModelCatalogTransport
      : fetchApiHttpTransport);
  const models = new Map<string, ApiModelSummary>();
  const cursors = new Set<string>();
  const current = () =>
    !options.signal?.aborted && (options.isCurrent?.() ?? true);
  let pageToken: string | undefined;
  for (let page = 0; page < maxCatalogPages; page += 1) {
    if (!current()) return { ok: false, kind: 'cancelled' };
    let response;
    try {
      response = await transport(
        descriptor.wire.modelsRequest(apiKey, pageToken),
        options.signal,
      );
    } catch (error) {
      return {
        ok: false,
        kind: current() ? connectionErrorKind(error) : 'cancelled',
      };
    }
    if (!current()) return { ok: false, kind: 'cancelled' };
    if (response.status < 200 || response.status >= 300)
      return {
        ok: false,
        kind: descriptor.wire.classifyFailure(response.status, response.json),
      };
    // A successful status from a partial transport is not a complete inventory.
    if (
      options.requireComplete &&
      (response.status !== 200 || response.catalogPageSignals?.contentRange)
    )
      return { ok: false, kind: 'malformed' };
    const parsed = descriptor.wire.parseModels(
      response.json,
      options.requireComplete,
    );
    if (
      !parsed ||
      (options.requireComplete &&
        response.catalogPageSignals?.linkNext &&
        !parsed.nextPageToken)
    )
      return { ok: false, kind: 'malformed' };
    pageToken = parsed.nextPageToken;
    // Repeated continuations can't prove a complete account inventory.
    if (pageToken && cursors.has(pageToken))
      return { ok: false, kind: 'malformed' };
    if (pageToken) cursors.add(pageToken);
    options.observeModelPage?.(response.json);
    for (const model of parsed.models)
      if (!models.has(model.id)) models.set(model.id, model);
    if (!pageToken) break;
  }
  if (!current()) return { ok: false, kind: 'cancelled' };
  if (pageToken && options.requireComplete)
    return { ok: false, kind: 'malformed' };
  return { ok: true, models: [...models.values()] };
}
