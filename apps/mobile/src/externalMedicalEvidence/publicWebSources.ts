import type { EvidenceReference } from '@orot/agent-runtime';
import {
  normalizePublicWebPage,
  type PublicWebSource,
} from '@orot/model-runtime';
export { isPublicWebUrl, type PublicWebSource } from '@orot/model-runtime';

export const PUBLIC_WEB_SOURCE_ID = 'public-web';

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

type PublicWebReference = Pick<
  EvidenceReference,
  'sourceKind' | 'sourceId' | 'locator'
>;

function rawSources(
  reference: PublicWebReference,
): readonly unknown[] | undefined {
  if (!isPublicWebReference(reference)) return undefined;
  const locator = reference.locator;
  if (!locator || typeof locator !== 'object' || Array.isArray(locator))
    return undefined;
  const value = locator as Record<string, unknown>;
  return value.kind === 'public_web_search' && Array.isArray(value.sources)
    ? value.sources
    : undefined;
}

/** Keep the original page position for a retained reference even if a neighbor is unusable. */
export function publicWebSourceEntries(reference: PublicWebReference) {
  return (
    rawSources(reference)?.flatMap((value, ordinal) => {
      const source = normalizePublicWebPage(value);
      return source ? [{ ordinal, source }] : [];
    }) ?? []
  );
}

/** Revalidate saved links before display or opening. A bad page does not hide its valid neighbors. */
export function publicWebSources(
  reference: PublicWebReference,
): readonly PublicWebSource[] | undefined {
  const entries = publicWebSourceEntries(reference);
  return entries.length ? entries.map(entry => entry.source) : undefined;
}

/** Normalize before a new reference is registered, counted, or persisted. */
export function admittedPublicWebSources(
  citations: readonly PublicWebSource[],
) {
  return distinctPublicWebSources(
    citations.flatMap(value => {
      const page = normalizePublicWebPage(value);
      return page ? [page] : [];
    }),
  );
}

/** Protected execution snapshots retain the exact previously admitted pages. A rendered
 * partial archive is not authority to restore a malformed workflow reference. */
export function hasCanonicalPublicWebSources(
  reference: PublicWebReference,
): boolean {
  const raw = rawSources(reference);
  const entries = publicWebSourceEntries(reference);
  return (
    !!raw?.length &&
    entries.length === raw.length &&
    entries.every(({ ordinal, source }) => {
      const original = raw[ordinal] as Record<string, unknown>;
      return original.title === source.title && original.url === source.url;
    })
  );
}
