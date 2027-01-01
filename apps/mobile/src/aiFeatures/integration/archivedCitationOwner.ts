import type { EvidenceReference } from '@orot/agent-runtime';
import type { ArchivedCitationTarget } from '../../ragConversation/useArchivedCitationOpen';

/** Stands for a citation pressed while the archive could not be read. The owner
 * says which one it is, so its source is found on the next try. */
export const pressedKind = 'pressed_citation';
export const pressedCitation = (
  { turnId }: ArchivedCitationTarget,
  sourceKind: EvidenceReference['sourceKind'],
): EvidenceReference => ({
  sourceKind,
  sourceId: turnId,
  sourceRevision: pressedKind,
  evidenceId: turnId,
  evidenceRevision: pressedKind,
  locator: { kind: pressedKind },
  effectiveTime: null,
  reviewState: 'unknown',
});
/** Both the resolved and locked placeholder routes carry the exact original
 * archive owner; the placeholder cannot select a new source. */
export const archivedCitationDetail = (
  target: ArchivedCitationTarget,
  ordinal: number,
  reference: EvidenceReference,
) => ({
  kind: 'detail' as const,
  reference,
  owner: {
    sessionId: target.sessionId,
    sessionVersion: target.sessionVersion,
    requestId: target.turnId,
    operationRunId: 'archived-citation',
    archiveCitation: {
      createdAt: target.createdAt,
      ordinal,
      ...(target.summary ? { summary: target.summary } : {}),
    },
  },
});
