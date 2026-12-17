import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import type { ReportModelAnalysis } from './dailyReportModelAnalysis';
import { stableJson } from './evidenceUtils';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type { DailyReportSupplement } from './dailyReportSupplement';

type Prepared = Awaited<ReturnType<typeof prepareDailyReportFacts>>;
type Ref = { readonly source: string; readonly recordId: string };
const key = (source: string, id: string) => stableJson([source, id]);
const documentSource = (source: string) =>
  source === 'source_record' || source === 'evidence_span';

/** Existing Daily remote consent does not cover imported medical document input.
 * Keep the local snapshot intact, and admit only provider facts whose complete
 * typed lineage does not cross that boundary. */
export function dailyReportRemoteFacts(
  prepared: Prepared,
  snapshot: DailyReportSnapshotResult,
  calendar?: Awaited<ReturnType<typeof prepareReportCalendar>>,
  supplement?: DailyReportSupplement,
) {
  const local = new Map<
    string,
    {
      kind: string;
      parents: readonly string[];
      canUseOpaqueParent: boolean;
      recording?: string;
    }[]
  >();
  const safe = new Set<string>();
  const opaqueParents = new Set(snapshot.recipientProvenance?.opaqueParentIds);
  const audioParents = new Set(snapshot.recipientProvenance?.audioParentIds);
  for (const row of [
    ...snapshot.values,
    ...(snapshot.baselineValues ?? []),
    ...(snapshot.behaviorValues ?? []),
  ]) {
    const id = row.record.id;
    const list = local.get(id) ?? [];
    list.push({
      kind: row.kind,
      parents: row.record.provenance.sourceRecordIds,
      canUseOpaqueParent:
        row.record.provenance.origin !== 'derived' &&
        row.record.provenance.origin !== 'imported',
      ...(row.kind === 'transcript_segment'
        ? { recording: row.record.recordingSourceId }
        : {}),
    });
    local.set(id, list);
  }
  // Prove lineage from its roots outward: unresolved, cyclic, or document
  // ancestry never becomes eligible. A typed transcript's validated audio
  // parent may be outside these preselected rows, but cannot shadow a row.
  for (let changed = true; changed;) {
    changed = false;
    for (const [id, rows] of local) {
      if (
        !safe.has(id) &&
        rows.every(
          row =>
            !documentSource(row.kind) &&
            (row.recording === undefined || audioParents.has(row.recording)) &&
            row.parents.every(
              parent =>
                safe.has(parent) ||
                (!local.has(parent) &&
                  ((parent === row.recording && audioParents.has(parent)) ||
                    (row.canUseOpaqueParent && opaqueParents.has(parent)))),
            ),
        )
      ) {
        safe.add(id);
        changed = true;
      }
    }
  }
  const admitted = new Set(
    prepared.sourceSnapshot.records.map(ref => key(ref.source, ref.recordId)),
  );
  // These are exact facts from separately re-proven Calendar and supplement
  // owners, not arbitrary external rows admitted to the display snapshot.
  const externallyOwned = new Set<string>();
  if (calendar && calendar.snapshot.isCurrent()) {
    const source = key(calendar.source.source, calendar.source.recordId);
    if (
      calendar.facts.some(fact =>
        fact.sourceReferences.some(
          ref => key(ref.source, ref.recordId) === source,
        ),
      )
    )
      externallyOwned.add(source);
  }
  if (supplement?.current()) {
    const records = new Set(
      supplement.records.map(ref => key(ref.source, ref.recordId)),
    );
    for (const fact of supplement.facts) {
      for (const ref of fact.sourceReferences) {
        const identity = key(ref.source, ref.recordId);
        if (
          records.has(identity) &&
          (ref.source === 'conversation_image' ||
            (ref.source === 'meal' && supplement.includesMeals))
        )
          externallyOwned.add(identity);
      }
    }
  }
  const indexes = prepared.facts.flatMap((fact, index) => {
    const allowed = (ref: Ref) =>
      admitted.has(key(ref.source, ref.recordId)) &&
      !documentSource(ref.source) &&
      (local.has(ref.recordId)
        ? safe.has(ref.recordId) &&
          local.get(ref.recordId)?.some(row => row.kind === ref.source)
        : externallyOwned.has(key(ref.source, ref.recordId)));
    return fact.sourceReferences.length && fact.sourceReferences.every(allowed)
      ? [index]
      : [];
  });
  const facts = indexes.map(index => prepared.providerFacts[index]!);
  return { facts, indexes };
}

/** Return provider-local aliases to the unchanged presentation snapshot only
 * after the ordinary Daily validator has checked the compact provider array. */
export function remapDailyReportSelection(
  result: { indexes: number[]; analysis: ReportModelAnalysis[] },
  map: readonly number[],
) {
  return {
    indexes: result.indexes.map(index => map[index]!),
    analysis: result.analysis.map(item => ({
      ...item,
      evidenceIndexes: item.evidenceIndexes.map(index => map[index]!),
      ...(item.kind === 'action'
        ? { guidanceIndex: map[item.guidanceIndex]! }
        : {}),
    })),
  };
}
