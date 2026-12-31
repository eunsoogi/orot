import type { SqlExecutor } from '@orot/storage';
import type { EvidenceSourceReadResult } from '../../aiFeatures/integration/evidenceSourceDocument';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  hasObservationMembers,
  observationMembers,
  onDemand,
  overviewObservationMember,
  overviewObservationMemberSql,
  type ObservationMember,
} from '../../healthEvidence/overviewObservationMembers';
import { readSelectedObservationRecords } from '../../healthEvidence/healthContext/selectedPatternRecords';
import type { OverviewMetricProjection } from './metricProjection';

export type OverviewComparisonSource = Readonly<{
  readonly members: readonly ObservationMember[];
  readonly ownerCurrent: () => boolean;
  readonly reference: EvidenceReference;
}>;

const owners = new WeakMap<SqlExecutor, () => boolean>();
const sources = new WeakMap<object, OverviewComparisonSource>();

export function bindOverviewComparisonOwner(
  tx: SqlExecutor,
  current: () => boolean,
) {
  owners.set(tx, current);
}

/** Keep the exact membership on the existing comparison object even when a
 * display facet replaces only the surrounding chart. */
export function bindOverviewComparisonSource(
  tx: SqlExecutor,
  metric: OverviewMetricProjection,
) {
  const ownerCurrent = owners.get(tx);
  if (!ownerCurrent) return metric;
  for (const comparison of [metric.comparison, metric.sameTimeSteps]) {
    if (!comparison || !hasObservationMembers(comparison)) continue;
    const members = onDemand(() => observationMembers(comparison) ?? []);
    const reference = onDemand((): EvidenceReference => {
      const revision = fingerprint(members());
      const id = 'overview-comparison-' + revision;
      return {
        sourceKind: 'personal_record',
        sourceId: id,
        evidenceId: id,
        sourceRevision: revision,
        evidenceRevision: revision,
        locator: { kind: 'local-evidence', token: id },
        effectiveTime: null,
        reviewState: 'unknown',
      };
    });
    sources.set(comparison, {
      ownerCurrent,
      get members() {
        return members();
      },
      get reference() {
        return reference();
      },
    });
  }
  return metric;
}

export function overviewComparisonSource(metric: OverviewMetricProjection) {
  const comparison =
    metric.metric === 'steps' && metric.sameTimeSteps
      ? metric.sameTimeSteps
      : metric.comparison;
  return comparison ? sources.get(comparison) : undefined;
}

/** Only an explicit source click reads original rows. Changes to some other
 * record cannot invalidate this comparison's original contributors. */
export async function readOverviewComparisonSource(
  tx: SqlExecutor,
  source: OverviewComparisonSource,
  signal: AbortSignal,
  current: () => boolean,
): Promise<EvidenceSourceReadResult> {
  const active = () => !signal.aborted && current() && source.ownerCurrent();
  if (!active()) return { status: 'unavailable' };
  const expected = new Map(
    source.members.map(member => [member.id, member.revision]),
  );
  const records = await readSelectedObservationRecords(
    tx,
    [...expected.keys()],
    signal,
    (record, row) =>
      active() &&
      overviewObservationMember(row.source_member)?.revision ===
        expected.get(record.id),
    `${overviewObservationMemberSql} AS source_member`,
    'local-source',
  );
  if (!active()) return { status: 'unavailable' };
  if (!records) return { status: 'changed' };
  return {
    status: 'available',
    retainedSourceCurrent: active,
    document: {
      sourceKind: 'personal_record',
      records: [...records.values()].map(record => ({
        kind: 'health_observation',
        record,
      })),
    },
  };
}

export type OverviewComparisonSourceReader = (
  source: OverviewComparisonSource,
  signal: AbortSignal,
  current: () => boolean,
) => Promise<EvidenceSourceReadResult>;
