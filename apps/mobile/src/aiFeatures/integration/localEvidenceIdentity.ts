import type { EvidenceReference } from '@orot/agent-runtime';

/** Finds the stored source behind the alias of one turn. */
export type LocalEvidenceIdentityResolver = (
  reference: EvidenceReference,
) => EvidenceReference | undefined;
