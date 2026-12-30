import type { ProviderResult } from './contracts';

/** A separate public-query boundary cannot accept private conversation messages or tool history.
 * The caller owns query review/consent and workflow-call accounting before invoking it. */
export interface PublicWebSearchRequest {
  readonly query: string;
}

/** One public citation on a model-generated explanation. */
export interface PublicWebSource {
  readonly url: string;
  readonly title: string;
}

/** Cited model-generated explanation; citations are not fetched original page passages. */
export interface PublicWebSearchResponse {
  readonly text: string;
  readonly callCount: number;
  readonly citations: readonly PublicWebSource[];
}

export type PublicWebSearch = (
  request: PublicWebSearchRequest,
  options?: { readonly signal?: AbortSignal },
) => Promise<ProviderResult<PublicWebSearchResponse>>;

/** The existing public URL policy protects both provider citations and explicit link taps. */
export function isPublicWebUrl(value: string): boolean {
  if (value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      ['https:', 'http:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password
    );
  } catch {
    return false;
  }
}

/** A bad page is not a bad search. Preserve exact safe URLs; only presentation titles may shorten. */
export function normalizePublicWebPage(value: unknown): PublicWebSource | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  if (
    typeof source.title !== 'string' ||
    !source.title.trim() ||
    typeof source.url !== 'string' ||
    !isPublicWebUrl(source.url)
  )
    return undefined;
  // Preserve the established UTF-16 length bound without splitting a supplementary character.
  const title =
    source.title.length > 256
      ? `${source.title.slice(0, 255).replace(/[\uD800-\uDBFF]$/u, '')}…`
      : source.title;
  return { title, url: source.url };
}
