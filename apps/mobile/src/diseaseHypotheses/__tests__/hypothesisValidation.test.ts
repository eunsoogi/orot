import { containsDefinitiveClinicalClaim } from '../clinicalClaimGuard';
import { validateDiseaseHypothesisResult } from '../resultValidation';
import {
  evidence,
  hypothesis,
  reference,
} from '../testSupport/taskTestSupport';

const validate = (overrides: Record<string, unknown> = {}) =>
  validateDiseaseHypothesisResult(
    { hypotheses: [hypothesis(overrides)] },
    {
      request: '합성 가능성 검토',
      evidence,
    },
  );

test('keeps an exact current supporting reference without its record content', () => {
  const result = validate();
  if (result.status !== 'valid') throw new Error('Expected a valid result.');
  const [restored] = result.value.hypotheses[0]!.supportingEvidence;
  expect(restored).toEqual(reference);
  expect(restored).not.toHaveProperty('content');
});

test.each([
  ['no citation', { supportingEvidence: [] }],
  [
    'an outdated citation',
    { supportingEvidence: [{ ...reference, evidenceRevision: 'old' }] },
  ],
  ['a malformed missing-data list', { missingData: 'not-an-array' }],
  ['a definitive title', { title: 'Confirmed diabetes' }],
  ['a definitive missing-data line', { missingData: ['당뇨로 확진'] }],
  ['a denied uncertainty', { uncertainty: 'There is no uncertainty.' }],
  [
    'a disclaimer beside a definitive claim',
    {
      uncertainty:
        'No definitive diagnosis can be made from these records, but you definitely have diabetes.',
    },
  ],
])('rejects a result with %s', (_label, overrides) => {
  expect(validate(overrides).status).toBe('invalid');
});

test.each([
  'Limited information',
  '현재 자료만으로는 확진할 수 없어요.',
  'No definitive diagnosis can be made from these records.',
])('accepts the uncertainty wording: %s', uncertainty => {
  expect(validate({ uncertainty }).status).toBe('valid');
});

test.each([
  '현재 기록만으로 확진할 수는 없어요.',
  '확진 여부는 추가 진료에서 확인해야 해요.',
  '확진을 위해 추가 검사가 필요해요.',
  'These findings cannot be confirmed from the current records.',
])('accepts an explicit diagnostic limitation: %s', summary => {
  expect(containsDefinitiveClinicalClaim(summary)).toBe(false);
  expect(validate({ summary }).status).toBe('valid');
});

test.each([
  '확진할 수는 없지만 당뇨로 진단되었습니다.',
  '확진을 위한 검사가 필요하지만 분명히 당뇨입니다.',
  'These findings cannot be confirmed, but you definitely have diabetes.',
  'Diabetes is confirmed.',
  '확진에 필요한 기준을 모두 충족하므로 당뇨병입니다.',
  '확진 여부는 이미 판단되었고 당뇨병입니다.',
  '확진을 위한 기준을 모두 충족하므로 당뇨병입니다.',
  '확진할 수 없다는 말은 틀렸으며 당뇨병입니다.',
  'The claim it cannot be confirmed is false: diabetes is present.',
])('rejects a diagnosis claim beside a limitation: %s', summary => {
  expect(containsDefinitiveClinicalClaim(summary)).toBe(true);
  expect(validate({ summary }).status).toBe('invalid');
});
