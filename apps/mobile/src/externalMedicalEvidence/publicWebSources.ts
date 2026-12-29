import type { EvidenceReference } from '@orot/agent-runtime';

export const PUBLIC_WEB_SOURCE_ID = 'public-web';
export interface PublicWebSource {
  readonly title: string;
  readonly url: string;
}

/** Web citations are provider-returned links on a generated explanation, not paper identifiers. */
export function isPublicWebReference(
  reference: Pick<EvidenceReference, 'sourceKind' | 'sourceId' | 'locator'>,
): boolean {
  return (
    reference.sourceKind === 'external_medical' &&
    reference.sourceId === PUBLIC_WEB_SOURCE_ID
  );
}

/** Every provider may cite one page many times. Keep each page once and never cut
 * the list: the explanation can refer to any page that the provider returned. */
export function distinctPublicWebSources(
  citations: readonly PublicWebSource[],
) {
  const links = new Map(citations.map(({ url, title }) => [url, title]));
  return Array.from(links, ([url, title]) => ({ title, url }));
}

/** Validate persisted references again before handing a URL to the operating system. */
export function publicWebSources(
  reference: Pick<EvidenceReference, 'sourceKind' | 'sourceId' | 'locator'>,
): readonly PublicWebSource[] | undefined {
  if (!isPublicWebReference(reference)) return undefined;
  const locator = reference.locator;
  if (!locator || typeof locator !== 'object' || Array.isArray(locator))
    return undefined;
  const value = locator as Record<string, unknown>;
  if (
    value.kind !== 'public_web_search' ||
    !Array.isArray(value.sources) ||
    !value.sources.length
  )
    return undefined;
  const sources: PublicWebSource[] = [];
  for (const entry of value.sources) {
    if (!entry || typeof entry !== 'object') return undefined;
    const source = entry as Record<string, unknown>;
    if (
      typeof source.title !== 'string' ||
      !source.title.trim() ||
      source.title.length > 256 ||
      typeof source.url !== 'string' ||
      source.url.length > 2048
    )
      return undefined;
    if (!isPublicWebUrl(source.url)) return undefined;
    sources.push({ title: source.title, url: source.url });
  }
  return sources;
}

/** One web URL policy for source citations and explicit Markdown link taps. */
export function isPublicWebUrl(value: string): boolean {
  if (value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      ['https:', 'http:'].includes(url.protocol) &&
      !!url.hostname &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
