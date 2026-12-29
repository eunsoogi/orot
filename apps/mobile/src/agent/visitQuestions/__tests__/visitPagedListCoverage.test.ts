import type { EvidenceBatch, EvidenceCoverage } from '@orot/agent-runtime';
import {
  NO_SUPPORTED_OVERVIEW_VISIT_TOPIC,
  noTopicAfterCompleteRead,
} from '../completeOverviewVisitContract';
import { visitSeedMode } from '../overviewVisitRecordGuidance';

const item: EvidenceBatch['items'][number] = {
  sourceKind: 'personal_record',
  sourceId: 'source-1',
  sourceRevision: 'revision',
  evidenceId: 'evidence-1',
  evidenceRevision: 'revision',
  locator: { value: 'synthetic' },
  effectiveTime: null,
  reviewState: 'unknown',
  content: '합성 수면 기록',
};
const period: EvidenceCoverage = {
  sourceKind: 'personal_record',
  searchedSourceIds: ['source-1'],
  gaps: [],
  truncated: false,
  resultLimit: 5,
  returnedCount: 1,
};
const seed: EvidenceBatch = {
  items: [item],
  coverage: [period],
  conflicts: [],
};
const lastPage: EvidenceCoverage = {
  ...period,
  sourceKind: 'generated_artifact',
  searchedSourceIds: [],
  selectionMethod: 'paged_retrieval',
  resultLimit: 8,
  returnedCount: 0,
};
const firstPage = { ...lastPage, truncated: true, nextCursor: 'page-1' };

function readings(rows: readonly EvidenceCoverage[], conflicts: string[] = []) {
  const evidence = { ...seed, coverage: [period, ...rows], conflicts };
  const noTopic = {
    status: 'needs_clarification',
    message: NO_SUPPORTED_OVERVIEW_VISIT_TOPIC,
  };
  return {
    mode: visitSeedMode({ request: 'synthetic', evidence }, seed),
    acceptsNoTopic: !!noTopicAfterCompleteRead(noTopic, { evidence }),
  };
}

test.each<[string, readonly EvidenceCoverage[]]>([
  ['no list', []],
  ['one whole page', [lastPage]],
  ['a list read to its last page', [firstPage, lastPage]],
  ['pages left to read', [firstPage]],
])('counts %s as complete', (_name, rows) => {
  expect(readings(rows)).toEqual({ mode: 'complete', acceptsNoTopic: true });
});

test.each<[string, readonly EvidenceCoverage[]]>([
  ['a gap on an earlier page', [{ ...firstPage, gaps: ['gap'] }, lastPage]],
  ['a gap on the last page', [firstPage, { ...lastPage, gaps: ['gap'] }]],
  [
    'a list that could not be read',
    [
      firstPage,
      {
        ...lastPage,
        selectionMethod: undefined,
        unavailable: true,
        gaps: ['local_read_unavailable'],
      },
    ],
  ],
  ['records that were left out', [{ ...period, truncated: true }]],
  [
    'an external search with more results',
    [{ ...lastPage, sourceKind: 'external_medical', truncated: true }],
  ],
])('still holds back for %s', (_name, rows) => {
  expect(readings(rows)).toEqual({ mode: 'mixed', acceptsNoTopic: false });
});

test('still holds back for a conflict and for a changed record', () => {
  expect(readings([firstPage, lastPage], ['conflict'])).toEqual({
    mode: undefined,
    acceptsNoTopic: false,
  });
  const changed = { ...item, evidenceRevision: 'changed' };
  const evidence = {
    items: [changed],
    coverage: [period, firstPage, lastPage],
    conflicts: [],
  };
  expect(visitSeedMode({ request: 'synthetic', evidence }, seed)).toBe(
    undefined,
  );
});
