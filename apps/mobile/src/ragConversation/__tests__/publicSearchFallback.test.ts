import { acceptsLocalPublicSearchFallback } from '../publicSearchFallback';
import { publicSearchFailureGaps } from '../../aiFeatures/integration/publicSearchFailure';
import type { TaskResponderInput } from '@orot/agent-runtime';

const value = {
  answerKind: 'grounded',
  answer: '합성 기록 요약',
};
function input(): TaskResponderInput {
  return {
    request: '내 기록을 요약해 줘',
    evidence: {
      items: [
        {
          sourceKind: 'personal_record',
          sourceId: 'record',
          sourceRevision: '1',
          evidenceId: 'record-evidence',
          evidenceRevision: '1',
          locator: {},
          effectiveTime: null,
          reviewState: 'reviewed',
          content: '합성 기록',
        },
      ],
      conflicts: [],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: ['record'],
          gaps: [],
          truncated: false,
          resultLimit: 1,
          returnedCount: 1,
        },
        {
          sourceKind: 'external_medical',
          searchedSourceIds: ['public-web'],
          gaps: [publicSearchFailureGaps.offline],
          truncated: true,
          resultLimit: 1,
          returnedCount: 0,
        },
      ],
    },
  };
}

test('only actual coverage and evidence, not a model completion label, permit a local answer', () => {
  expect(acceptsLocalPublicSearchFallback(value, input())).toBe(true);
  expect(
    acceptsLocalPublicSearchFallback(
      { ...value, completion: 'complete' },
      input(),
    ),
  ).toBe(true);
});

test.each([
  'unknown external gap',
  'local gap',
  'local truncation',
  'other destination',
  'conflict',
  'literature request',
  'external item',
  'missing local coverage',
])('rejects fallback with %s', kind => {
  const current = JSON.parse(JSON.stringify(input()));
  const coverage = current.evidence.coverage;
  if (kind === 'unknown external gap') coverage[1].gaps = ['unknown failure'];
  if (kind === 'local gap') coverage[0].gaps = ['missing records'];
  if (kind === 'local truncation') coverage[0].truncated = true;
  if (kind === 'other destination')
    coverage[1].searchedSourceIds = ['europe-pmc'];
  if (kind === 'conflict') current.evidence.conflicts = ['conflict'];
  if (kind === 'literature request')
    current.request = '수면 관련 논문을 설명해 줘';
  if (kind === 'external item')
    current.evidence.items[0].sourceKind = 'external_medical';
  if (kind === 'missing local coverage')
    coverage[0].searchedSourceIds = ['other'];
  expect(acceptsLocalPublicSearchFallback(value, current)).toBe(false);
});

test.each(['웹에서 수면 자료를 찾아 줘', 'Search online for sleep research'])(
  'does not replace an explicit public lookup with local facts: %s',
  request => {
    expect(
      acceptsLocalPublicSearchFallback(value, { ...input(), request }),
    ).toBe(false);
  },
);

test('accepts an explicitly ranked local sample, but not a real local coverage gap', () => {
  const current = input();
  const ranked = {
    ...current,
    evidence: {
      ...current.evidence,
      coverage: current.evidence.coverage.map(entry =>
        entry.sourceKind === 'personal_record'
          ? {
              ...entry,
              truncated: true,
              selectionMethod: 'ranked_retrieval' as const,
            }
          : entry,
      ),
    },
  };
  expect(acceptsLocalPublicSearchFallback(value, ranked)).toBe(true);
  const missing = {
    ...ranked,
    evidence: {
      ...ranked.evidence,
      coverage: ranked.evidence.coverage.map(entry =>
        entry.sourceKind === 'personal_record'
          ? { ...entry, gaps: ['missing records'] }
          : entry,
      ),
    },
  };
  expect(acceptsLocalPublicSearchFallback(value, missing)).toBe(false);
});

/** An earlier web search returned one result; a later one failed. */
function withUsedWeb() {
  const current = JSON.parse(JSON.stringify(input()));
  const { items, coverage } = current.evidence;
  items.push({
    ...items[0],
    sourceKind: 'external_medical',
    sourceId: 'public-web',
    evidenceId: 'web-result-1',
  });
  coverage.splice(1, 0, {
    sourceKind: 'external_medical',
    searchedSourceIds: ['public-web'],
    gaps: [],
    truncated: true,
    resultLimit: 1,
    returnedCount: 1,
  });
  return current;
}

test('a web result that an earlier search returned stays usable beside a failed one', () => {
  expect(acceptsLocalPublicSearchFallback(value, withUsedWeb())).toBe(true);
});

test.each<[string, (current: ReturnType<typeof withUsedWeb>) => void]>([
  ['a web result without its search', c => c.evidence.coverage.splice(1, 1)],
  [
    'more web results than the searches returned',
    c => c.evidence.items.push({ ...c.evidence.items[1], evidenceId: 'web-2' }),
  ],
  [
    'a gap in the search that returned the result',
    c => (c.evidence.coverage[1].gaps = ['partial page']),
  ],
  [
    'a result of the failed search',
    c => {
      c.evidence.coverage.splice(1, 1);
      c.evidence.coverage[1].returnedCount = 1;
    },
  ],
  [
    'a search that also covered another source',
    c => c.evidence.coverage[1].searchedSourceIds.push('europe-pmc'),
  ],
  [
    'an external result that is not from the web search',
    c => (c.evidence.items[1].sourceId = 'europe-pmc'),
  ],
  ['a conflict', c => c.evidence.conflicts.push('conflict')],
  [
    'a gap in personal records',
    c => (c.evidence.coverage[0].gaps = ['missing records']),
  ],
  ['no personal record', c => c.evidence.items.shift()],
  ['a web request', c => (c.request = '웹에서 수면 자료를 찾아 줘')],
  ['a literature request', c => (c.request = '수면 관련 논문을 설명해 줘')],
])('a used web result does not excuse %s', (_name, change) => {
  const current = withUsedWeb();
  change(current);
  expect(acceptsLocalPublicSearchFallback(value, current)).toBe(false);
});
