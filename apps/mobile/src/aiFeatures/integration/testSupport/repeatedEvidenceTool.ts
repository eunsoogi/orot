import type {
  EvidenceBatch,
  EvidenceCoverage,
  EvidenceItem,
  EvidenceSearchRequest,
} from '@orot/agent-runtime';
import { syntheticReadTool, type SyntheticReads } from './growingEvidenceTool';

type EvidenceTimeRange = NonNullable<
  EvidenceSearchRequest['allowedScope']['timeRange']
>;

type Repeat = {
  readonly coverage?: (
    read: number,
    period: EvidenceTimeRange,
  ) => Partial<EvidenceCoverage>;
  readonly record?: true;
};

const day = (daysBefore: number) =>
  new Date(Date.UTC(2034, 0, 1) - daysBefore * 86_400_000).toISOString();

/** Reads that look different every time and still find nothing new. */
export const repeatedReads: Readonly<Record<string, Repeat>> = {
  'the same empty search': {},
  'another empty period each time': {
    coverage: (_read, period) => ({ requestedTimeRange: period }),
  },
  'another refused period each time': {
    coverage: (_read, period) => ({
      requestedTimeRange: period,
      gaps: ['requested_window_outside_allowed_period'],
    }),
  },
  'a failed read each time': {
    coverage: () => ({ gaps: ['synthetic_read_failed'] }),
  },
  'the same record under a new receipt each time': { record: true },
};

export function repeatedEvidence(repeat: Repeat): SyntheticReads {
  return ({
    admit = (item: EvidenceItem) => item,
    sourceKind = 'personal_record',
  } = {}) => {
    let reads = 0;
    const next = (request?: EvidenceSearchRequest): EvidenceBatch => {
      const bound = request?.allowedScope.timeRange;
      reads++;
      const item = repeat.record
        ? admit({
            sourceKind,
            sourceId: 'synthetic-repeat',
            sourceRevision: 'r1',
            evidenceId: `synthetic-receipt-${reads}`,
            evidenceRevision: 'r1',
            locator: { kind: 'record', id: `synthetic-receipt-${reads}` },
            effectiveTime: '2035-01-01T02:00:00Z',
            reviewState: 'reviewed',
            content: 'Synthetic repeated note',
          })
        : undefined;
      if (repeat.record && !item)
        throw new Error('Expected an admitted synthetic record.');
      return {
        items: item ? [item] : [],
        coverage: [
          {
            sourceKind,
            searchedSourceIds: item ? [item.sourceId] : [],
            gaps: [],
            truncated: false,
            resultLimit: 1,
            returnedCount: item ? 1 : 0,
            ...(bound && { requestedTimeRange: bound }),
            ...repeat.coverage?.(
              reads,
              // A run bound to one period always requests exactly that period.
              bound ?? {
                fromInclusive: day(reads + 1),
                toExclusive: day(reads),
              },
            ),
          },
        ],
        conflicts: [],
      };
    };
    return {
      tool: syntheticReadTool(sourceKind, next),
      next,
      reads: () => reads,
    };
  };
}
