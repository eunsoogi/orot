export type ModelCatalogResponseSignals = {
  readonly contentRange: boolean;
  readonly linkNext: boolean;
};

function linksToNextPage(link: string) {
  // Skip whole targets and quoted parameters so neither can masquerade as rel.
  const parameters =
    /<[^>]*>|;\s*([\w-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^\s;,]+))|"(?:\\.|[^"\\])*"/g;
  for (const [, key, quoted, token] of link.matchAll(parameters)) {
    if (key?.toLowerCase() !== 'rel') continue;
    const value = (
      quoted?.replace(/\\(.)/g, '$1') ??
      token ??
      ''
    ).toLowerCase();
    if (value.split(/\s+/).includes('next')) return true;
  }
  return false;
}

/** Read only pagination hints; never return or follow a server-supplied URL. */
export function modelCatalogResponseSignals(
  headers?: Pick<Headers, 'get'>,
): ModelCatalogResponseSignals {
  const link = headers?.get('link');
  return {
    contentRange: Boolean(headers?.get('content-range')),
    linkNext: Boolean(link && linksToNextPage(link)),
  };
}
