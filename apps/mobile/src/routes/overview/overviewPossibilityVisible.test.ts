import { overviewPossibilityVisible } from './overviewPossibilityVisible';

const inputs = {
  admitted: false,
  retained: false,
  display: { state: 'loading' } as const,
  active: true,
  session: {},
  phase: 'active',
  lease: undefined,
  sameKey: false,
};

test.each([
  { modelSelectionFailed: true },
  { restoreFailed: true },
  { quarantined: true },
  { leaseRefreshRequired: true },
])(
  'an unavailable session cannot certify an empty saved report: %j',
  session => {
    expect(overviewPossibilityVisible({ ...inputs, session })).toEqual({
      state: 'error',
    });
  },
);

test('a pending session remains loading and an admitted empty report remains empty', () => {
  expect(
    overviewPossibilityVisible({ ...inputs, session: { restoring: true } }),
  ).toEqual({ state: 'loading' });
  expect(
    overviewPossibilityVisible({
      ...inputs,
      admitted: true,
      sameKey: true,
      display: { state: 'empty' },
    }),
  ).toEqual({ state: 'empty' });
});
