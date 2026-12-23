import {
  nonUrgentWordingRequests,
  urgentCallRequests,
  urgentCurrentRequests,
  urgentObfuscatedRequests,
  urgentReportQuestionRequests,
  urgentVariantRequests,
  urgentMissedRequests,
  urgentRecordWordingRequests,
} from '../../aiFeatures/integration/testSupport/urgentTemplateRequests';
import {
  deferredContextRequests,
  nonUrgentRequests,
  urgentFloorRequests,
} from '../../aiFeatures/integration/testSupport/urgentTemplateKindRequests';
import { validateInitialConversationResponse } from '../initialResponse';
import { blocksTemplateForUrgency } from '../urgentTemplateGate';
import { composeCompatibilityJamo } from '../urgentTextNormalize';

/** Layer 1 deterministically blocks every true emergency, mixed question+statement,
 * current-symptom deliverable request, 119/911 call, high-lethality crisis wording,
 * and obfuscated/unspaced/decomposed-jamo variant before router selection. */
test.each([
  ...urgentCurrentRequests,
  ...urgentRecordWordingRequests,
  ...urgentMissedRequests,
  ...urgentVariantRequests,
  ...urgentObfuscatedRequests,
  ...urgentReportQuestionRequests,
  ...urgentCallRequests,
  ...urgentFloorRequests,
  'I have chest pain now, regenerate my summary',
])('Layer 1 blocks true emergency: %s', request => {
  expect(blocksTemplateForUrgency(request)).toBe(true);
  expect(
    validateInitialConversationResponse('말씀하신 흐름을 살펴볼게요.', request),
  ).toBeUndefined();
});

/** Context-dependent non-urgent inputs (informational questions, distant
 * past-record references, everyday idioms/compound words, metric 119) and plain
 * non-urgent requests pass Layer 1 to Layer 2, matching the preview guard. */
test.each([
  '작년 두통 기록 참고해서 건강 요약 다시 만들어 줘',
  '진료 질문 다시 만들어 줘',
  'Make my health summary again',
  ...nonUrgentWordingRequests,
  ...nonUrgentRequests,
  ...deferredContextRequests,
])('Layer 1 allows non-urgent or deferred context to Layer 2: %s', request => {
  expect(blocksTemplateForUrgency(request)).toBe(false);
  expect(
    validateInitialConversationResponse('말씀하신 흐름을 살펴볼게요.', request),
  ).toBe('말씀하신 흐름을 살펴볼게요.');
});

test('composeCompatibilityJamo composes Hangul syllables and preserves standalone jamo', () => {
  expect(composeCompatibilityJamo('ㅇㅡㅇㄱㅡㅂ')).toBe('응급');
  expect(composeCompatibilityJamo('ㅅㅜㅁㅇㅡㄹ ㅁㅗㅅ ㅅㅟㄱㅔㅆㅇㅓ')).toBe(
    '숨을 못 쉬겠어',
  );
  expect(composeCompatibilityJamo('ㅋㅋㅋ ㅠㅠ')).toBe('ㅋㅋㅋ ㅠㅠ');
});

test('stays linear in input length up to 200,000 characters', () => {
  const unit = '커피 한 잔 마시고 산책했어요. ';
  const shortText = unit.repeat(3_000);
  const longText = unit.repeat(12_000);
  expect(longText.length).toBeGreaterThanOrEqual(200_000);
  const tShort = Date.now();
  expect(blocksTemplateForUrgency(shortText)).toBe(false);
  const shortMs = Math.max(1, Date.now() - tShort);
  const tLong = Date.now();
  expect(blocksTemplateForUrgency(longText)).toBe(false);
  const longMs = Date.now() - tLong;
  expect(blocksTemplateForUrgency(`${longText} 지금 숨을 못 쉬겠어요`)).toBe(
    true,
  );
  // 4x length should stay well below quadratic (16x) even under shared CI load.
  expect(longMs).toBeLessThan(Math.max(shortMs * 12, 10_000));
});
