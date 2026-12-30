import type { DailyReportIdentity } from '@orot/domain';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { createDailyReportFeature } from './dailyReportFeature';
import { stableJson } from './evidenceUtils';
import { readForDisplay, readOnPress } from './openAnswerSource';
import { dailyReportSupplementDisplayRows } from './dailyReportSupplementDisplay';
import {
  createDailySupplementReaders,
  inspectDailySupplementRow,
  openDailySupplementRow,
} from './dailyReportSupplementReaders';
import type { EvidenceReference } from '@orot/agent-runtime';

import { dailyReportCitationPresentation } from './dailyReportCitationPresentation';

type Feature = ReturnType<typeof createDailyReportFeature>;
type Lookup = Awaited<ReturnType<Feature['lookup']>>;
/** `presentation` lists the links after a press and `saved-source` opens one.
 * `probe` lists them without a press. A model tool passes no mode.
 * `as-saved` cites the report that an answer just made, whatever happened to
 * its records since. */
type DailyReportSourceMode =
  'presentation' | 'probe' | 'saved-source' | 'as-saved';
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
  report: Pick<Feature, 'lookup'>;
  display?: ReturnType<typeof createDailySupplementReaders>;
}) {
  const display = input.display;
  return async (
    identity: DailyReportIdentity,
    runId: string,
    revision: number,
    signal: AbortSignal,
    mode?: DailyReportSourceMode,
    // A caller that has just read this exact revision may pass that result.
    known?: Lookup,
  ) => {
    const target = { identity, runId, revision };
    // Both UI steps (listing links and reopening a selected original) must
    // be independent of Calendar. New model evidence keeps the strict lookup.
    const lookup = () =>
      mode
        ? input.report.lookup(
            identity,
            signal,
            mode === 'as-saved' ? 'overview-presentation' : 'saved-source',
          )
        : input.report.lookup(identity);
    const before = known ?? (await lookup());
    const beforeStatus = lookupStatus(before, target);
    if (signal.aborted) return { status: 'unavailable' as const };
    if (beforeStatus !== 'current') return { status: beforeStatus };

    const data = await input.data();
    const discovery = await data.summaryArtifactDiscovery?.(input.registry);
    const detail = mode
      ? await discovery?.read(
          runId,
          signal,
          mode === 'as-saved' ? mode : 'saved-source',
        )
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
    if (!mode || mode === 'as-saved' || after.status !== 'saved')
      return { status: 'current' as const, sources };
    const verifiedOwner = after.presentationOwner;
    const dataOwner = data.isCurrentDatabase;
    const owner = () => verifiedOwner?.() === true && dataOwner?.() === true;

    // Keep supplemental indices stable when any row becomes unavailable.
    const rows =
      display && owner()
        ? dailyReportSupplementDisplayRows(after.context, after.report)
        : [];
    const reload = async (readSignal: AbortSignal) => {
      if (readSignal.aborted || !owner())
        throw new Error('Daily report source read interrupted.');
      const current = await input.report.lookup(
        identity,
        readSignal,
        'saved-source',
      );
      const status = lookupStatus(current, target);
      if (
        readSignal.aborted ||
        !owner() ||
        status === 'unavailable' ||
        (current.status === 'saved' && current.presentationOwner?.() !== true)
      )
        throw new Error('Daily report lookup failed.');
      // The list of links tells a replaced report from a removed one the same
      // way. Neither lends its rows to a link of this report.
      if (status === 'stale') return 'changed';
      return current.status === 'saved'
        ? dailyReportSupplementDisplayRows(current.context, current.report)
        : 'missing';
    };
    const open = (row: (typeof rows)[number], readSignal: AbortSignal) =>
      openDailySupplementRow(row, readSignal, owner, reload);
    const supplemental = display
      ? rows.map(row => display.register(readSignal => open(row, readSignal)))
      : [];
    const allSources = [...sources, ...supplemental];
    if (mode === 'saved-source')
      return { status: 'current' as const, sources: allSources };
    const presentation = await dailyReportCitationPresentation(
      after.report,
      sources,
      input.registry,
      signal,
    );
    const availableRows: { index: number; label: string }[] = [];
    for (const [index, row] of (presentation ? rows : []).entries()) {
      if (signal.aborted) return { status: 'unavailable' as const };
      const original = await inspectDailySupplementRow(row, signal);
      // Do not silently omit a supplemental link when its storage read failed.
      if (original.status === 'unavailable')
        return { status: 'unavailable' as const };
      if (original.status === 'available')
        availableRows.push({ index: sources.length + index, label: row.text });
    }
    const finalStatus = lookupStatus(await lookup(), target);
    if (signal.aborted) return { status: 'unavailable' as const };
    if (finalStatus !== 'current') return { status: finalStatus };
    if (!presentation) return { status: 'unavailable' as const };
    if (dataOwner?.() === false || (rows.length && !owner()))
      return { status: 'unavailable' as const };
    const labels = allSources.map((_source, index) => {
      const supplementalLabel = availableRows.find(
        row => row.index === index,
      )?.label;
      return supplementalLabel
        ? [supplementalLabel]
        : presentation.documentLabels?.[index];
    });
    return {
      status: 'current' as const,
      sources: allSources,
      presentation: {
        ...presentation,
        directSources: [
          ...presentation.directSources,
          ...availableRows.map(row => row.index),
        ],
        ...(labels.some(Boolean) && { documentLabels: labels }),
      },
      presentationOwnerCurrent: rows.length ? owner : dataOwner,
    };
  };
}

/** The feature service owns display dispatch; it does not expose it to model tools. */
export function createDailyReportSourceRouting(
  input: Omit<Parameters<typeof createDailyReportSourceResolver>[0], 'display'>,
) {
  const display = createDailySupplementReaders();
  const resolve = createDailyReportSourceResolver({ ...input, display });
  const dailyReportSources: typeof resolve = (...request) => {
    const [, , , signal, mode] = request;
    return !mode || mode === 'probe' || mode === 'as-saved'
      ? resolve(...request)
      : readOnPress(signal, () => resolve(...request), {
          status: 'unavailable' as const,
        });
  };
  return {
    dailyReportSources,
    readSource: (reference: EvidenceReference, signal: AbortSignal) => {
      const read = async (current: AbortSignal) =>
        display.get(reference)?.(current) ??
        input.registry.readSource(reference, current, 'saved-source');
      // A web or literature link needs no protected data.
      return reference.sourceKind === 'external_medical'
        ? read(signal)
        : readForDisplay(read)(signal);
    },
  };
}
