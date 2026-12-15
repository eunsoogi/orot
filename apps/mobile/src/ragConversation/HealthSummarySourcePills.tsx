import type { EvidenceReference } from '@orot/agent-runtime';
import { analysisSourceIdentity } from './analysisSourceIdentity';
import { ConversationSources } from './ConversationSources';
import type { HealthSummaryResult } from './healthSummary';
import type { SavedArchivedCitation } from './savedArchivedCitations';

/** Flatten already admitted section citations for display without touching the source resolver. */
export function HealthSummarySourcePills({
  result,
  identity,
  controlsDisabled,
  openArchivedCitation,
  onOpenSource,
  onLinkError,
}: {
  readonly result: HealthSummaryResult;
  readonly identity: string;
  readonly controlsDisabled: boolean;
  readonly openArchivedCitation?: (citation: SavedArchivedCitation) => void;
  readonly onOpenSource: (reference: EvidenceReference) => void;
  readonly onLinkError: () => void;
}) {
  const citationID = (section: number, index: number) =>
    `${identity}-section-${section}-citation-${index}`;
  if (result.archivedSectionCitations) {
    // An archive's labels/ordinals are not themselves authority to open it.
    if (!openArchivedCitation) return null;
    const items = result.archivedSectionCitations.flatMap((section, at) =>
      section.map((citation, index) => ({
        citation,
        id: citationID(at, index),
      })),
    );
    return (
      <ConversationSources
        references={[]}
        citationTestIDs={items.map(item => item.id)}
        archived={{
          citations: items.map(item => item.citation),
          open: openArchivedCitation,
        }}
        onOpenSource={onOpenSource}
        onLinkError={onLinkError}
        controlsDisabled={controlsDisabled}
        wrap
      />
    );
  }
  const seen = new Set<string>();
  const items = result.analysis.hypotheses.flatMap((section, at) =>
    [...section.supportingEvidence, ...section.contraryEvidence].flatMap(
      (reference, index) => {
        const key = analysisSourceIdentity(reference);
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ reference, id: citationID(at, index) }];
      },
    ),
  );
  return (
    <ConversationSources
      references={items.map(item => item.reference)}
      citationTestIDs={items.map(item => item.id)}
      onOpenSource={onOpenSource}
      onLinkError={onLinkError}
      controlsDisabled={controlsDisabled}
      wrap
    />
  );
}
