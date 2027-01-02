import type { ReportModelFact } from './dailyReportModelAnalysis';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReadAt, type DailyRead } from './dailyReportReadPolicy';

/** Advertise only canonical indexes in the exact selected snapshot. */
export function collectDailyReadOffers(
  snapshot: DailyReportSnapshotResult,
  groups: readonly (readonly number[])[],
  day: DailyReportCalendarWindow,
) {
  const admitted = new Map<number, DailyRead>();
  const available = new Map<DailyRead['name'], number[]>();
  groups.forEach((_, index) => {
    const read = dailyReadAt(snapshot, groups, day, index);
    if (!read) return;
    admitted.set(index, read);
    const indexes = available.get(read.name) ?? [];
    indexes.push(index);
    available.set(read.name, indexes);
  });
  return { admitted, available };
}

/** Deferred excerpts retain their original ordinal; only a checked graph quote
 * can later admit the page. A linked parent remains nonclinical metadata. */
export function markDailyDeferredFacts(
  admitted: ReadonlyMap<number, DailyRead>,
  facts: readonly ReportModelFact[],
): readonly ReportModelFact[] {
  const deferred = new Set<number>();
  for (const { span } of admitted.values()) {
    if (!span) continue;
    deferred.add(span.index);
    if (span.parentMetadata) deferred.add(span.parentMetadata.index);
  }
  return facts.map((fact, index) =>
    deferred.has(index) ? { ...fact, undeliveredDocumentEvidence: true } : fact,
  );
}

/** Verify the allowlisted Apple on-device selection before opening a native owner. */
export function isAllowlistedDailyOnDeviceSelection(
  selected: Extract<
    import('./provider').SelectedAiResolution,
    { status: 'ready' }
  >,
  isOnDeviceProvider: (providerId: string) => boolean,
  appleModelId: string,
): boolean {
  return (
    !selected.remoteProcessing &&
    isOnDeviceProvider(selected.provider.id) &&
    selected.provider.capabilities.toolCalling &&
    selected.option.privacyBoundary === 'on-device' &&
    selected.option.availability.status === 'available' &&
    selected.option.provider === selected.provider &&
    selected.modelId === appleModelId &&
    selected.option.modelId === selected.modelId &&
    selected.selection.providerId === selected.provider.id &&
    selected.selection.modelId === selected.modelId &&
    selected.onDeviceSelectionWitness?.isCurrent() === true
  );
}
