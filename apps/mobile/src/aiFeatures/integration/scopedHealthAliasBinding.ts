import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableEvidenceReference } from './stableEvidenceReference';
import { activeScopedHealthRun } from './scopedHealthRunRegistry';
import { scopedHealthLiveProof } from '../../healthEvidence/healthContext/scopedHealthLiveProof';
import type { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import type { ScopedEvidenceStatus } from '../../healthEvidence/healthContext/scopedEvidenceMutation';

export type ScopedHealthAliasBinding = {
  run: NonNullable<ReturnType<typeof activeScopedHealthRun>>;
  proof: ReturnType<typeof scopedHealthLiveProof>;
  mutationGeneration: number;
  deletionGeneration: number;
};
const liveAliases = new WeakMap<
  LocalEvidenceReferenceRegistry,
  Map<string, ScopedHealthAliasBinding>
>();
export function scopedHealthAliasBinding(
  registry: LocalEvidenceReferenceRegistry,
  report: HealthContextReport,
  ownedRun?: ScopedHealthRun,
) {
  const proof = scopedHealthLiveProof(report);
  // Use the exact caller-owned lifetime, never whichever report happens
  // to share the conversational registry at this moment.
  const run = ownedRun ?? proof?.run ?? activeScopedHealthRun(registry);
  if (!run?.current()) return;
  return {
    run,
    proof: proof?.run === run ? proof : undefined,
    mutationGeneration: report.mutationGeneration,
    deletionGeneration: report.deletionGeneration,
  };
}
export function retainScopedHealthAlias(
  registry: LocalEvidenceReferenceRegistry,
  alias: EvidenceReference,
  binding: ScopedHealthAliasBinding | undefined,
) {
  if (!binding) return;
  const entries = liveAliases.get(registry) ?? new Map();
  const key = stableEvidenceReference(alias);
  entries.set(key, binding);
  if (binding.proof) binding.run.coverAlias(key);
  liveAliases.set(registry, entries);
}
export function scopedHealthProofForAlias(
  registry: LocalEvidenceReferenceRegistry,
  alias: EvidenceReference,
) {
  return liveAliases.get(registry)?.get(stableEvidenceReference(alias));
}

/** No witness means no changed-generation relaxation, including same-value ABA.
 * A historical saved-source display uses its separate existing reader. */
export async function readScopedHealthAlias(
  binding: ScopedHealthAliasBinding,
  signal: AbortSignal,
  read: () => Promise<HealthContextReport>,
): Promise<{
  status: ScopedEvidenceStatus;
  report?: HealthContextReport;
  current?: () => boolean;
  commitCurrent?: () => boolean;
}> {
  if (signal.aborted || !binding.run.current()) return { status: 'cancelled' };
  if (binding.proof) return binding.proof.readCurrent(signal);
  const report = await read();
  if (signal.aborted || !binding.run.current()) return { status: 'cancelled' };
  if (
    report.mutationGeneration !== binding.mutationGeneration ||
    report.deletionGeneration !== binding.deletionGeneration
  )
    return { status: 'changed' };
  const current = () => !signal.aborted && binding.run.current();
  return { status: 'current', report, current, commitCurrent: current };
}
