import type { SqlExecutor } from '@orot/storage';
import type { ResearchArtifact } from './researchArtifactStorage';
import { isPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import { periodPolicies } from './storedPeriodPolicies';
import { assertPeriodNotRemoved } from './conversationPeriodRemoval';
import { assertSummaryPeriodCurrent } from './symptomSummaryPeriods';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';

export const researchPeriodPolicies = (
  tx: SqlExecutor,
  ids: readonly number[],
) =>
  periodPolicies(tx, 'research_period_policy', 'artifact_id', ids.map(String));

/** Legacy period captures cannot identify already removed contributors from aggregate
 * equality alone. Keep their encrypted snapshots intact; only regeneration under a
 * new identity can replace an unverifiable legacy result. Current-policy captures
 * retain ordinary source validation without a global generation lifetime limit. */
export async function legacyResearchPeriodAvailable(
  tx: SqlExecutor,
  item: ResearchArtifact,
  policies = researchPeriodPolicies(tx, [item.id]),
) {
  const policy = await policies(String(item.id));
  if (policy !== undefined) return policy === 'current';
  for (const source of item.inputSources) {
    if (
      !isPeriodSummarySource(source) ||
      !['measurements', 'activity'].includes(source.scope.topic)
    )
      continue;
    try {
      await assertPeriodNotRemoved(tx, source);
      await assertSummaryPeriodCurrent(tx, source, true);
    } catch (error) {
      if (error instanceof RetainedSourceInvalidError) return false;
      throw error;
    }
  }
  return true;
}

export async function markResearchPeriodPolicy(
  tx: SqlExecutor,
  id: number,
  available: boolean,
) {
  await tx.execute(
    'INSERT OR IGNORE INTO research_period_policy(artifact_id,status) VALUES (?,?)',
    [id, available ? 'current' : 'quarantined'],
  );
}

/** Metadata only, to explain why a quarantined result cannot be opened. */
export async function readQuarantinedResearch(tx: SqlExecutor, id: number) {
  const row = (
    await tx.execute(
      "SELECT a.id,json_extract(a.snapshot_json,'$.createdAt') AS created_at FROM research_artifacts a JOIN research_period_policy p ON p.artifact_id=a.id WHERE a.id=? AND p.status='quarantined'",
      [id],
    )
  ).rows[0];
  return row
    ? {
        id: Number(row.id),
        createdAt: String(row.created_at),
        reason: 'unverifiable_legacy_period' as const,
        recovery: 'regenerate' as const,
      }
    : null;
}
