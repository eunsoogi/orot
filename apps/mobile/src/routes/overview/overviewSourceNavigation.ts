import type { EvidenceReference } from '@orot/agent-runtime';
import type { ColdConversationSourceOwner } from '../../aiFeatures/integration/coldConversationSourceResolvers';

/** Opens a saved report source from At a Glance. The route owner checks that
 * it is still current before navigating; a failed link reports an error. */
export type OverviewSourceNavigation = {
  readonly onOpenSource: (
    reference: EvidenceReference,
    owner?: ColdConversationSourceOwner,
  ) => void;
  readonly onLinkError: () => void;
};
