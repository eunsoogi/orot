import type { EvidenceBatch, EvidenceCoverage, EvidenceItem } from '../src';
import {
  advancesNativeEvidence,
  nativeReadObservation,
} from '../src/multiAgent/nativeReadProgress';

const record = (id: string, content = `note ${id}`, receipt = id): EvidenceItem => ({
  sourceKind: 'generated_artifact',
  sourceId: id,
  sourceRevision: 'r1',
  evidenceId: receipt,
  evidenceRevision: 'r1',
  locator: { receipt },
  effectiveTime: '2035-01-01T00:00:00Z',
  reviewState: 'unreviewed',
  content,
});
const batch = (
  items: EvidenceItem[] = [],
  coverage: Partial<EvidenceCoverage> = {},
  rest: Partial<EvidenceBatch> = {},
): EvidenceBatch => ({
  items,
  coverage: [
    {
      sourceKind: 'generated_artifact',
      searchedSourceIds: items.map((item) => item.sourceId),
      gaps: [],
      truncated: false,
      resultLimit: 5,
      returnedCount: items.length,
      ...coverage,
    },
  ],
  conflicts: [],
  ...rest,
});
/** Whether the last read of one tool advances the run after the earlier ones. */
function advances(...reads: EvidenceBatch[]) {
  const last = reads.at(-1)!;
  const earlier = reads.slice(0, -1);
  return advancesNativeEvidence({
    observation: nativeReadObservation('tool', last),
    batch: last,
    known: earlier.flatMap((read) => read.items),
    seen: earlier.map((read) => nativeReadObservation('tool', read)),
  });
}
const period = (day: number) => ({
  requestedTimeRange: {
    fromInclusive: `2035-01-0${day}T00:00:00Z`,
    toExclusive: `2035-01-0${day + 1}T00:00:00Z`,
  },
});
const page = (cursor: string) => ({
  selectionMethod: 'paged_retrieval' as const,
  truncated: true,
  nextCursor: cursor,
});

test.each<[string, EvidenceBatch, EvidenceBatch]>([
  ['another empty period', batch([], period(1)), batch([], period(2))],
  [
    'another refused period',
    batch([], { ...period(1), gaps: ['outside'] }),
    batch([], { ...period(2), gaps: ['outside'] }),
  ],
  [
    'a repeated unavailable read',
    batch([], { unavailable: true, gaps: ['unreadable'] }),
    batch([], { unavailable: true, gaps: ['unreadable'] }),
  ],
  [
    'another page cursor for the same record',
    batch([record('a')], page('page-1')),
    batch([record('a')], page('page-2')),
  ],
  [
    'another receipt for the same record',
    batch([record('a', 'same', 'e1')]),
    batch([record('a', 'same', 'e2')]),
  ],
  [
    'a new receipt whose reader found nothing new',
    batch([record('a', 'mean 72', 'e1')]),
    batch([record('b', 'mean 72, another period', 'e2')], { noNewFindings: true }),
  ],
])('%s is not progress', (_name, first, second) => {
  expect(advances(first)).toBe(true);
  expect(advances(first, second)).toBe(false);
});

test.each<[string, EvidenceBatch]>([
  ['another record', batch([record('b')])],
  ['changed content of the same record', batch([record('a', 'corrected')])],
  ['the next page with another record', batch([record('b')], page('page-2'))],
  ['a first empty result', batch()],
  ['a newly stated gap', batch([record('a')], { gaps: ['partial'] })],
  ['a newly stated conflict', batch([record('a')], {}, { conflicts: ['two values'] })],
  ['new checked metadata', batch([record('a')], {}, { readMetadata: { status: 'other' } })],
])('%s is progress', (_name, second) => {
  expect(advances(batch([record('a')]), second)).toBe(true);
});

test('a record known only from the report itself still counts once', () => {
  const read = batch([record('a')]);
  expect(
    advancesNativeEvidence({
      observation: nativeReadObservation('tool', read),
      batch: read,
      known: read.items,
      seen: [nativeReadObservation('another-tool', read)],
    }),
  ).toBe(true);
});
