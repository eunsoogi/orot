import { validateDiseaseHypothesisResult } from '../resultValidation';
import {
  evidence,
  hypothesis,
  reference,
} from '../testSupport/taskTestSupport';

const input = { request: '가능성 확인', evidence };
const section = hypothesis({ supportingEvidence: [reference.evidenceId] });

test('a disease assessment keeps its three-section bound', () => {
  const validate = (count: number) =>
    validateDiseaseHypothesisResult(
      { hypotheses: Array.from({ length: count }, () => section) },
      input,
    ).status;
  expect(validate(3)).toBe('valid');
  expect(validate(4)).toBe('invalid');
});

test('a disease assessment still has to state its uncertainty', () => {
  expect(
    validateDiseaseHypothesisResult(
      { hypotheses: [{ ...section, uncertainty: '' }] },
      input,
    ).status,
  ).toBe('invalid');
});
