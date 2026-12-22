import type { EvidenceReference } from '@orot/agent-runtime';
import {
  isPeriodSummarySource,
  type SavedGeneratedResearchSource,
  type SavedSummarySource,
} from '../../diseaseHypotheses/savedSummaries';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import { isSelectedPatternLocator } from '../../storage/savedPatternAttachment';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { openSavedRecordSource } from './openSavedRecordSource';

const unavailable = { status: 'unavailable' } as const;

/** Opens what a link in a saved result points to: a record or a period as it
 * is now, and an earlier AI result as it was saved. An edit never refuses the
 * link; only a hidden, removed or deleted target is missing. Returns undefined
 * when the target has no such view. */
export async function openSavedSource(
  source: SavedSummarySource,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult | undefined> {
  if (signal.aborted) return unavailable;
  if (isPeriodSummarySource(source)) {
    const { scope } = source;
    const report = await data.readHealthContext?.(
      scope.window,
      [scope.topic],
      signal,
    );
    return !report || signal.aborted
      ? unavailable
      : {
          status: 'available',
          document: { sourceKind: 'health_context_period', scope, report },
        };
  }
  if ('records' in source)
    return source.records.length
      ? openSavedRecordSource(source, data, signal)
      : undefined;
  if (isSelectedPatternLocator(source.reference.locator)) return;
  if (source.kind === 'generated_research')
    return openSavedResearch(source, data, registry, signal);
  const owner =
    source.kind === 'generated_summary'
      ? await data.summaryArtifactDiscovery?.(registry)
      : await data.conversationArtifactDiscovery?.(registry);
  if (signal.aborted) return unavailable;
  const opened = await owner?.openSaved?.(source.id);
  return signal.aborted ? unavailable : opened;
}

/** The saved research text with its links. The links join the caller's
 * registry for display only: they open their targets, but every read or check
 * for a model, a tool or a new result refuses them. The same saved result
 * always gets the same links in a new registry, so a view that keeps no
 * registry can open one of them by repeating this call. */
async function openSavedResearch(
  source: SavedGeneratedResearchSource,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult | undefined> {
  const discovery = await data.researchArtifactDiscovery?.();
  if (signal.aborted) return unavailable;
  if (!discovery?.openSaved) return;
  const saved = await discovery.openSaved(source.id);
  if (signal.aborted) return unavailable;
  if (!saved)
    return (await discovery.readUnavailableMetadata?.(source.id))
      ? { ...unavailable, reason: 'unverifiable_legacy_period' }
      : { status: 'missing' };
  const links: EvidenceReference[] = [];
  for (const input of saved.content.inputSources) {
    // Research that this result was built on brings its own links along, so
    // that they also stay the same. A saved result never cites itself.
    const research =
      'kind' in input && input.kind === 'generated_research'
        ? input
        : undefined;
    const inner =
      research && (await openSavedResearch(research, data, registry, signal));
    const open = async (current: AbortSignal) =>
      research && inner
        ? (await discovery.openSaved(research.id))
          ? inner
          : ({ status: 'missing' } as const)
        : ((await openSavedSource(input, data, registry, current)) ??
          unavailable);
    links.push(
      referenceOnly(
        registry.add({
          reference: input.reference,
          content: '',
          readSource: async () => unavailable,
          validate: async () => false,
          openSaved: open,
        }),
      ),
    );
  }
  if (signal.aborted) return unavailable;
  return {
    status: 'available',
    document: {
      sourceKind: 'generated_artifact',
      metadata: saved.metadata,
      research: { ...saved.content, inputSources: [] },
      sources: [...saved.sources, ...links],
      sourceStatus: 'unknown',
    },
  };
}
