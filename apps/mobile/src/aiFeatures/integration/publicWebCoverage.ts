import type { EvidenceCoverage } from '@orot/agent-runtime';
import { PUBLIC_WEB_SOURCE_ID } from '../../externalMedicalEvidence/publicWebSources';

/** Each search writes a new explanation, even for the same links. Only a link
 * that no earlier search of this run returned is a new finding. */
export function publicWebCoverage() {
  const known = new Set<string>();
  return (links: readonly { readonly url: string }[]): EvidenceCoverage => {
    const repeated = links.every(({ url }) => known.has(url));
    for (const { url } of links) known.add(url);
    return {
      sourceKind: 'external_medical',
      searchedSourceIds: [PUBLIC_WEB_SOURCE_ID],
      gaps: [],
      truncated: true,
      resultLimit: 1,
      returnedCount: 1,
      ...(repeated && { noNewFindings: true as const }),
    };
  };
}
