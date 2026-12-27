import type { AllowedEvidenceScope, EvidenceItem } from '../src';
import { validateEvidenceBatch } from '../src/multiAgent/evidence';
import { isValidPeriod, modelFacingScope } from '../src/multiAgent/evidencePeriod';

const timeRange = {
  fromInclusive: '2034-12-31T15:00:00.000Z',
  toExclusive: '2035-01-28T15:00:00.000Z',
};
const localDays = { first: '2035-01-01', last: '2035-01-28' };
const open: AllowedEvidenceScope = { sourceKinds: ['personal_record'] };
const exact: AllowedEvidenceScope = { ...open, timeRange };
const withDays: AllowedEvidenceScope = { ...exact, localDays };

const item = (effectiveTime: string | null, effectiveDate?: string): EvidenceItem => ({
  sourceKind: 'personal_record',
  sourceId: 'synthetic',
  sourceRevision: '1',
  evidenceId: 'synthetic',
  evidenceRevision: '1',
  locator: { kind: 'synthetic' },
  effectiveTime,
  ...(effectiveDate === undefined ? {} : { effectiveDate }),
  reviewState: 'unreviewed',
  content: 'Synthetic record.',
});
const accepted = (scope: AllowedEvidenceScope, value: EvidenceItem) =>
  validateEvidenceBatch(
    {
      items: [value],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: ['synthetic'],
          ...(scope.timeRange ? { requestedTimeRange: scope.timeRange } : {}),
          gaps: [],
          truncated: false,
          resultLimit: 1,
          returnedCount: 1,
        },
      ],
      conflicts: [],
    },
    scope,
    1,
  ) === undefined;

test.each([
  ['2034-12-31', false],
  ['2035-01-01', true],
  ['2035-01-28', true],
  ['2035-01-29', false],
  ['2035-01-10T00:00:00Z', false],
])('a period that names its days places a record of %s by its date', (date, expected) => {
  expect(accepted(withDays, item(null, date))).toBe(expected);
});

test('a record without a date is refused by every period', () => {
  expect(accepted(withDays, item(null))).toBe(false);
  expect(accepted(exact, item(null))).toBe(false);
  expect(accepted(open, item(null))).toBe(true);
});

test('a period without days refuses a date, as before', () => {
  expect(accepted(exact, item(null, '2035-01-10'))).toBe(false);
});

test('a record with a time follows the exact range, whatever its date says', () => {
  expect(accepted(withDays, item('2035-01-28T14:59:59.999Z'))).toBe(true);
  expect(accepted(withDays, item('2035-01-28T15:00:00.000Z', '2035-01-28'))).toBe(false);
});

test('days need a period and an order', () => {
  expect(isValidPeriod(withDays)).toBe(true);
  expect(isValidPeriod({ ...open, localDays })).toBe(false);
  expect(isValidPeriod({ ...exact, localDays: { first: '2035-01-28', last: '2035-01-01' } })).toBe(
    false,
  );
  expect(isValidPeriod({ ...exact, localDays: { first: 'today', last: 'today' } })).toBe(false);
});

test('a prompt reads the bounds of the period and not its days', () => {
  expect(modelFacingScope(withDays)).toEqual(exact);
  expect(modelFacingScope(exact)).toBe(exact);
});
