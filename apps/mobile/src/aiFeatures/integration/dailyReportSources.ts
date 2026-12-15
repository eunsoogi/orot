import type { DailyReportIdentity } from '@orot/domain';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { createDailyReportFeature } from './dailyReportFeature';
import { stableJson } from './evidenceUtils';

import { dailyReportCitationPresentation } from './dailyReportCitationPresentation';

type Feature = ReturnType<typeof createDailyReportFeature>;
type Lookup = Awaited<ReturnType<Feature['lookup']>>;
type DailyReportSourceStatus = 'current' | 'stale' | 'deleted' | 'unavailable';

function lookupStatus(
  lookup: Lookup,
  target: { readonly runId: string; readonly revision: number },
): DailyReportSourceStatus {
  if (lookup.status === 'saved')
    return lookup.runId === target.runId && lookup.revision === target.revision
      ? 'current'
      : 'stale';
  if (lookup.status === 'error') return 'unavailable';
  if (lookup.status === 'deleted' || lookup.status === 'missing')
    return 'deleted';
  if (lookup.status === 'stale')
    return lookup.sourceStatus === 'deleted' ? 'deleted' : 'stale';
  return 'unavailable';
}

/** Reopen source links only while the exact saved report revision remains active. */
export function createDailyReportSourceResolver(input: {
  data: () => Promise<AiFeatureLocalData>;
  registry: LocalEvidenceReferenceRegistry;
  report: Feature;
}) {
  return async (
    identity: DailyReportIdentity,
    runId: string,
    revision: number,
    signal: AbortSignal,
    mode?: 'presentation' | 'saved-source',
    // A caller that has just proven this exact revision, with no awaited work
    // since, may pass that result instead of repeating the same full source
    // reproof back to back. The read below is still bracketed by `after`.
    proven?: Lookup,
  ) => {
    const target = { identity, runId, revision };
    // Both UI steps (listing links and reopening a selected original) must
    // be independent of Calendar. New model evidence keeps the strict lookup.
    const lookup = () =>
      mode
        ? input.report.lookup(identity, signal, 'saved-source')
        : input.report.lookup(identity);
    const before = proven ?? (await lookup());
    const beforeStatus = lookupStatus(before, target);
    if (signal.aborted) return { status: 'unavailable' as const };
    if (beforeStatus !== 'current') return { status: beforeStatus };

    const data = await input.data();
    const discovery = await data.summaryArtifactDiscovery?.(input.registry);
    const detail = mode
      ? await discovery?.read(runId, signal, 'saved-source')
      : await discovery?.read(runId, signal);
    const after = await lookup();
    const afterStatus = lookupStatus(after, target);
    if (signal.aborted) return { status: 'unavailable' as const };
    if (afterStatus !== 'current') return { status: afterStatus };
    if (!detail || detail.metadata.type !== 'daily_report')
      return { status: 'unavailable' as const };
    if (detail.sourceStatus === 'changed') return { status: 'stale' as const };
    if (detail.sourceStatus !== 'current')
      return { status: 'unavailable' as const };

    // Only citations attached to report claims are available as original sources.
    const cited = detail.content.hypotheses.flatMap(
      item => item.supportingEvidence,
    );
    const available = new Map(
      detail.sources.map(source => [stableJson(source), source]),
    );
    const links = cited.map(source => available.get(stableJson(source)));
    if (links.some(source => !source))
      return { status: 'unavailable' as const };
    const sources = [
      ...new Map(links.map(source => [stableJson(source), source!])).values(),
    ];
    if (mode !== 'presentation') return { status: 'current' as const, sources };
    if (after.status !== 'saved') return { status: 'unavailable' as const };
    const presentation = await dailyReportCitationPresentation(
      after.report,
      sources,
      input.registry,
      signal,
    );
    const finalStatus = lookupStatus(await lookup(), target);
    if (signal.aborted) return { status: 'unavailable' as const };
    if (finalStatus !== 'current') return { status: finalStatus };
    if (!presentation || data.isCurrentDatabase?.() === false)
      return { status: 'unavailable' as const };
    return {
      status: 'current' as const,
      sources,
      presentation,
      presentationOwnerCurrent: data.isCurrentDatabase,
    };
  };
}
