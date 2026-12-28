import { reuseResearchInputAliases } from './researchInputAliasReuse';
import { reusableResearchInputGraph } from './researchInputGraph';
import type { AiFeatureLocalData } from './localData';
import type {
  LocalEvidenceReferenceRegistry,
  EvidenceSourceReadResult,
} from './evidenceRegistry';
import { restoreRetainedSources } from './restoreRetainedSources';
import { RetainedSourceInvalidError } from './retainedSourceError';
import { stableJson } from './evidenceUtils';

const changedInputErrors = new Set([
  'Research dependency changed.',
  'Research dependency graph unavailable.',
  'Research input changed.',
  'Research input descriptor changed.',
  'Research input alias unavailable.',
]);

/** Rebind retained private input links and recheck the research snapshot
 * after the reads. A restore that is fenced by commit events passes
 * `recheck: false` and uses the first snapshot. */
export async function readResearchSource(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  id: string,
  revision: string,
  signal: AbortSignal,
  recheck = true,
): Promise<EvidenceSourceReadResult> {
  const discovery = await data.researchArtifactDiscovery?.();
  if (!discovery || signal.aborted) return { status: 'unavailable' };
  const current = await discovery.read(id, signal);
  if (!current) {
    const unavailable = await discovery.readUnavailableMetadata?.(id);
    return unavailable
      ? { status: 'unavailable', reason: 'unverifiable_legacy_period' }
      : { status: 'missing' };
  }
  if (current.metadata.revision !== revision) return { status: 'changed' };
  let restored: {
    readonly sourceChanged: boolean;
    readonly mapping: ReadonlyMap<
      string,
      import('@orot/agent-runtime').EvidenceReference
    >;
  };
  try {
    const supported = await reusableResearchInputGraph(
      current.content.inputSources,
      data,
      signal,
    );
    restored = supported
      ? {
          sourceChanged: false,
          mapping: await reuseResearchInputAliases(
            current.content.inputSources,
            registry,
            data,
            signal,
          ),
        }
      : await restoreRetainedSources(
          current.content.inputSources,
          registry,
          data,
        );
  } catch (error) {
    if (signal.aborted) return { status: 'unavailable' };
    // Changed or removed inputs belong to this research item alone; keep cycles
    // and unexpected reader errors throwing so callers do not mask them.
    if (
      error instanceof RetainedSourceInvalidError ||
      (error instanceof Error && changedInputErrors.has(error.message))
    )
      return { status: 'changed' };
    throw error;
  }
  if (restored.sourceChanged || signal.aborted) return { status: 'changed' };
  const inputs = current.content.inputSources.map(source =>
    restored.mapping.get(stableJson(source.reference)),
  );
  if (inputs.some(source => !source)) return { status: 'unavailable' };
  const latest = recheck ? await discovery.read(id, signal) : current;
  if (!latest) return { status: 'missing' };
  if (latest.metadata.revision !== revision) return { status: 'changed' };
  return {
    status: 'available',
    document: {
      sourceKind: 'generated_artifact',
      metadata: latest.metadata,
      research: { ...latest.content, inputSources: [] },
      sources: [
        ...latest.sources,
        ...inputs.filter((source): source is NonNullable<typeof source> =>
          Boolean(source),
        ),
      ],
      sourceStatus: 'unknown',
    },
  };
}
