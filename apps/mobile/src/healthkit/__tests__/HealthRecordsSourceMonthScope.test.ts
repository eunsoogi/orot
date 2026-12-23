import {
  notifyLocalSourceDeleted,
  subscribeLocalSourceDeletion,
  type LocalSourceDeletionOrigin,
  type RemovedRecord,
} from '../../storage/localDataClearEvents';
import { healthMetricSourceScope } from '../observeHealthMetricSources';

const window = {
  fromInclusive: '2026-11-01T00:00:00.000Z',
  toInclusive: '2026-11-30T23:59:59.123456Z',
};
const id = 'fictional-sample';
const point = (effectiveAt: string): RemovedRecord => ({
  effectiveAt,
  kind: 'health_observation',
  concept: 'heart_rate',
  observationKind: 'measurement',
  numeric: true,
});
const before = point('2026-10-31T23:59:59.999900Z');
const after = point('2026-12-01T08:59:59.123457+09:00');
const lower = point('2026-11-01T09:00:00.000+09:00');
const upper = point('2026-11-30T23:59:59.123456Z');

function affects(
  row: RemovedRecord | undefined,
  input?: {
    origin?: LocalSourceDeletionOrigin;
    owner?: boolean;
    category?: string;
  },
) {
  const scope = healthMetricSourceScope(
    input?.category ?? 'heart_rate',
    window,
  );
  let answer: boolean | undefined;
  const stop = subscribeLocalSourceDeletion((origin, ids) => {
    answer = scope(ids, origin);
  });
  try {
    notifyLocalSourceDeleted(input?.origin ?? 'healthkit', new Set([id]), {
      records: new Map(row ? [[id, row]] : []),
      ...(input?.owner !== false
        ? { healthKitRemovalOwner: { database: {}, mayRefresh: () => true } }
        : {}),
    });
    return answer;
  } finally {
    stop();
  }
}

test('only exact fully outside attested observations avoid withdrawal', () => {
  expect(affects(before)).toBe(false);
  expect(affects(after)).toBe(false);
  expect(affects(lower)).toBe(true);
  expect(affects(upper)).toBe(true);
  expect(
    affects({
      ...before,
      startedAt: before.effectiveAt,
      endedAt: lower.effectiveAt,
    }),
  ).toBe(true);
});

test('canonical effective start and recorded end exclude wholly disjoint intervals', () => {
  const oldInterval = {
    ...point('2026-10-30T00:00:00.000Z'),
    endedAt: '2026-10-30T01:00:00.000Z',
  };
  const futureInterval = {
    ...point('2026-12-01T00:00:00.000Z'),
    endedAt: '2026-12-01T01:00:00.000Z',
  };
  expect(affects(oldInterval)).toBe(false);
  expect(affects(futureInterval)).toBe(false);
  expect(affects({ ...oldInterval, later: [futureInterval] })).toBe(false);
  expect(affects({ ...oldInterval, endedAt: lower.effectiveAt })).toBe(true);
  expect(affects({ ...oldInterval, endedAt: 'not-a-timestamp' })).toBe(true);
  expect(affects({ ...before, startedAt: oldInterval.effectiveAt })).toBe(true);
});

test('evaluate before and every subsequent recorded version, for edits and deletion', () => {
  expect(affects({ ...before, later: [after], deleted: true })).toBe(false);
  expect(affects({ ...before, later: [after, lower], deleted: true })).toBe(
    true,
  );
  expect(affects({ ...lower, later: [after] })).toBe(true);
});

test('unknown time, historically uncertain point kind and other read routes stay conservative', () => {
  expect(affects(undefined)).toBe(true);
  expect(affects(point('not-a-timestamp'))).toBe(true);
  expect(affects({ ...before, startedAt: 'not-a-timestamp' })).toBe(true);
  expect(affects({ ...before, endedAt: lower.effectiveAt })).toBe(true);
  expect(affects({ ...before, numeric: undefined })).toBe(true);
  expect(affects({ ...before, observationKind: undefined })).toBe(true);
  expect(affects({ ...before, concept: undefined })).toBe(true);
  expect(affects(before, { owner: false })).toBe(true);
  expect(affects(before, { origin: 'local' })).toBe(true);
  expect(
    affects({ ...before, concept: 'body_mass' }, { category: 'body_mass' }),
  ).toBe(false);
});
