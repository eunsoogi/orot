import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';

/** The actual report request and registry are paired before any provider tool
 * can read. Ordinary Conversation and restored options do not activate it. */
const runs = new WeakMap<LocalEvidenceReferenceRegistry, ScopedHealthRun>();
/** Pair an existing action-owned lifetime with its exact run registry. A
 * supplemental reader never creates, replaces, or outlives the action. */
export function bindScopedHealthRun(
  registry: LocalEvidenceReferenceRegistry,
  run: ScopedHealthRun,
) {
  const old = runs.get(registry);
  if (old) return old === run && run.current();
  if (
    !run.own(() => {
      if (runs.get(registry) === run) runs.delete(registry);
    })
  )
    return false;
  runs.set(registry, run);
  return true;
}
export function beginScopedHealthRun(
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
) {
  const old = runs.get(registry);
  if (old?.signal === signal && old.current()) return old;
  if (old) old.dispose();
  const run = new ScopedHealthRun(signal);
  runs.set(registry, run);
  return run;
}
export function activeScopedHealthRun(
  registry: LocalEvidenceReferenceRegistry,
) {
  const run = runs.get(registry);
  return run?.current() ? run : undefined;
}
export async function disposeScopedHealthRun(
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
) {
  const run = runs.get(registry);
  if (run?.signal !== signal) return;
  runs.delete(registry);
  await run.dispose();
}
